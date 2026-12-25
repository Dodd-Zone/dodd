// Which settings a file has, without their values: for .env, compose, JSON, YAML and TOML files.
// The command is `dodd setting-names`; dodd.mjs calls main() here.
//
// The rule that shapes the whole file: nothing from the input is printed unless it is certainly a
// name. A file that does not parse gives no names; a line or key the tool is unsure about is left
// out and counted. No message ever carries text from the file, a parser error or the arguments.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const help = `Prints the names of the settings in a file, never a value.

  dodd setting-names <file> [--format env|json|yaml|toml]

The format follows the file name (.env, *.env, .env.*, .json, .jsonc, .yaml, .yml, .toml);
--format names it for any other file. A nested name is printed as a.b.c, a name inside a
list as a[].b. In a compose file the names of "environment: [ NAME=value ]" are printed too.

What it is not sure about is left out, and the last line says how many lines that were:
a name that looks like a key, token or password, an entry of a settings list without
"NAME=value". A damaged JSON, YAML or TOML file gives no name.

Of an env file only these lines are read: blank lines, comments, and NAME=value or
"export NAME=value" from the start of the line, the value being one word without blanks,
quotes, backslashes, brackets, < > or commands, or text in single or double quotes
without commands, with at most a comment behind it that has its quote marks in pairs; a
backslash at the end of a quoted text or a comment, and any invisible character outside
quotes, count as other lines. Any other line anywhere in the file gives no name at all, and
the last line says which line it was. An empty setting directly below a long key-like value
is left out, as it could be the end of that value, and the end of a shorter key broken over
two lines can pass as a name.

A secret that stands where a name belongs is printed when it reads like a word, also a
short random one: "qzvkrtmw" passes as a name. The tool cannot tell those apart.

Exit: 0 printed, 1 the file cannot be read, 2 wrong call.`;

const MAX_BYTES = 2 * 1024 * 1024;
const FORMATS = ['env', 'json', 'yaml', 'toml'];

// ---------------------------------------------------------------- is it a name?

const SECRET_SHAPE = /^(?:sk|pk|rk|sq0|whsec|shpat|hf|pat)[-_](?=.*\d)[A-Za-z0-9_-]{12,}|^(?:gh[pousr]_|github_pat_|glpat-|xox[abprs]-|AIza|eyJ)[A-Za-z0-9_-]{8,}|^(?:AKIA|ASIA)[A-Z0-9]{12,}|^SG\.[A-Za-z0-9_-]{8,}/;

/** A piece between separators that reads like random text and not like words. */
function looksRandom(piece) {
  if (piece.length >= 8 && /^[0-9a-f]+$/i.test(piece) && /\d/.test(piece)) return true;
  if (piece.length < 8) return false;
  const digits = piece.match(/\d+/g) ?? [];
  if (digits.length >= 2 && piece.length >= 10) return true;
  if (digits.length && piece.length >= 16) return true;
  if (!/[a-z]/.test(piece) || !/[A-Z]/.test(piece)) return piece.length > 32;
  // Words in camelCase average well over three letters; random mixed case does not.
  const words = piece.match(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+/g) ?? [];
  return piece.length > 48 || (words.length >= 3 && piece.length / words.length < 3.2);
}

export function isName(text) {
  if (typeof text !== 'string' || text.length > 80) return false;
  if (!/^(?:@[a-z0-9][a-z0-9.-]*\/)?[A-Za-z_$][A-Za-z0-9_$.-]*$/.test(text)) return false;
  if (SECRET_SHAPE.test(text)) return false;
  const pieces = text.split(/[_.$@/-]+/).filter(Boolean);
  if (pieces.some(looksRandom)) return false;
  // Several short groups of letters and digits: an id or a key written in blocks.
  return pieces.filter((p) => /\d/.test(p) && /[a-z]/i.test(p) && p.length >= 4).length < 3;
}

/** A list entry that holds a setting's name in front of its value. */
const ENTRY = /^([A-Za-z_][A-Za-z0-9_.-]*)=/;

// One rule for JSON, YAML and TOML. In a list of settings every plain entry holds a name; in any
// list a map with "name" and "value" or "valueFrom" does.
const SETTINGS = new Set(['environment', 'env', 'extraEnv', 'environmentVariables']);
const isSettingsList = (key, parent) => SETTINGS.has(key) || (key === 'args' && parent === 'build');

// ---------------------------------------------------------------- collecting

function collector() {
  const names = new Set();
  const left = new Set();
  let damagedFrom; // damaged: no name is given
  let reason; // in fixed words, never text of the file
  /** Counts every line from `from` on that holds something; the number of the first one. */
  const leaveRest = (lines, from) => {
    let first;
    for (let i = from; i < lines.length; i++) {
      if (!/\S/.test(lines[i]) || /^\s*#/.test(lines[i])) continue;
      first ??= i + 1;
      left.add(i + 1);
    }
    return first;
  };
  return {
    add: (parts) => names.add(parts.join('.').replaceAll('.[]', '[]')),
    leave: (line) => left.add(line),
    /** No names, and every line from `from` on is counted. */
    unsure(lines, from) {
      leaveRest(lines, from);
    },
    /** The file is damaged at line index `at`: no name from it can be trusted. */
    damaged(lines, at = 0, why = 'the file does not parse') {
      names.clear();
      leaveRest(lines, 0);
      damagedFrom ??= at + 1;
      reason ??= why;
    },
    result: () => ({
      names: [...names],
      left: left.size,
      ...(damagedFrom && { damagedFrom, reason }),
    }),
  };
}

// ---------------------------------------------------------------- env

// Only a few plain forms are read. Everything else is doubt, so this never has to know how a shell
// would end an unusual value.
const EXPANSION = /\$\{[A-Za-z_][A-Za-z0-9_]*(?:(?::-|-|:\+|\+)[A-Za-z0-9_./:@,-]*)?\}/.source;
const UNQUOTED = new RegExp(`(?:[^\\s'"\`\\\\()[\\]{}$<>]|\\$[A-Za-z_][A-Za-z0-9_]*|${EXPANSION})*`, 'y');
const QUOTED = {
  "'": /[^']*/y,
  '"': new RegExp(`(?:[^"\`\\\\$]|\\\\[\\\\"$nrt]|${EXPANSION}|\\$(?![([{]))*`, 'y'),
};
const REST = /^(?:[ \t]*|[ \t]+#.*)$/; // what may stand behind a value
// White space other than space and tab, and what can't be seen: a shell takes it for text.
const ODD = /(?![ \t])[\s\p{C}]/u;
const PLAIN = 'it is not in a plain form. Put the value in quotes';
// The joiner between the parts of one emoji; in a comment it is part of the picture.
const JOINER = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}️])‍(?=\p{Extended_Pictographic})/gu;

/** A comment, or the blanks and comment behind a value. A quote mark without its partner can be the
 *  end of a value whose opening quote is lost. */
function calm(text) {
  const doubles = text.split('"').length - 1;
  const singles = text.match(/(?<!\p{L})'|'(?!\p{L})/gu)?.length ?? 0;
  return !ODD.test(text.replace(JOINER, '')) &&doubles % 2 === 0 && singles % 2 === 0 && !/\\[ \t]*$/.test(text);
}

// One line in doubt and the file gives no name.
function readEnv(lines, out) {
  // Some readers end a line at a lone CR, others keep it as part of the value.
  const cr = lines.findIndex((line) => line.includes('\r'));
  if (cr >= 0) return out.damaged(lines, cr, PLAIN);
  let above = ''; // the unquoted value on the line directly above
  for (let i = 0; i < lines.length; i++) {
    const before = above;
    above = '';
    const doubt = (why) => out.damaged(lines, i, why);
    if (/^[ \t]*(#.*)?$/.test(lines[i])) {
      if (!calm(lines[i])) return doubt(PLAIN);
      continue;
    }
    const m = /^(?:export )?([A-Za-z_][A-Za-z0-9_.-]*)=(?!=)(.*)$/.exec(lines[i]);
    if (!m) return doubt(PLAIN);
    const [, name, value] = m;
    if (!isName(name)) return doubt('its name looks like a key or is no ordinary name');
    const quote = QUOTED[value[0]];
    if (quote) {
      let line = value;
      let j = i;
      let at = 1;
      for (;;) {
        quote.lastIndex = at;
        quote.exec(line);
        at = quote.lastIndex;
        if (at < line.length || ++j === lines.length) break;
        line = lines[j];
        at = 0;
      }
      if (j === lines.length) return doubt('its quote is never closed');
      const tail = line.slice(at + 1);
      // A backslash before the closing quote: readers don't agree where such a text ends.
      if (line[at] !== value[0] || line[at - 1] === '\\' || !REST.test(tail) || !calm(tail)) return doubt(PLAIN);
      out.add([name]);
      i = j;
      continue;
    }
    UNQUOTED.lastIndex = 0;
    const word = UNQUOTED.exec(value)[0];
    const tail = value.slice(word.length);
    if (ODD.test(word) || !REST.test(tail) || !calm(tail)) return doubt(PLAIN);
    // Nothing behind '=' is also how the last line of a long key broken over two lines looks.
    if (!word && before.length >= 40 && /^[A-Za-z0-9+/_-]+$/.test(before) && /^[A-Za-z0-9_-]+$/.test(name)) out.leave(i + 1);
    else out.add([name]);
    above = word;
  }
}

// ---------------------------------------------------------------- JSON (with comments)

const JSON_TOKEN = /"(?:\\[^\n]|[^"\\\n])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[{}\[\]:,]|[^\s"{}\[\]:,/]+|[/"]/g;

function readJson(text, lines, out) {
  const tokens = [];
  let line = 1;
  let last = 0;
  for (const m of text.matchAll(JSON_TOKEN)) {
    for (let i = last; i < m.index; i++) if (text[i] === '\n') line++;
    last = m.index;
    if (!m[0].startsWith('//') && !m[0].startsWith('/*')) tokens.push({ t: m[0], line });
  }
  const bare = tokens.filter((tok, i) => !(tok.t === ',' && /^[}\]]$/.test(tokens[i + 1]?.t ?? '')));
  try {
    JSON.parse(bare.map((tok) => tok.t).join('\n'));
  } catch {
    return out.damaged(lines);
  }
  // The file is valid JSON from here on: a string followed by ':' is a key and nothing else.
  const stack = []; // one entry per open { or [ : the path part it adds, or null for "left out"
  let key;
  const open = () => stack.filter((s) => s.key !== undefined).map((s) => s.key);
  // A list of settings holds names inside values: not printed, so counted.
  const settingsList = (at) => stack[at]?.array && isSettingsList(stack[at].name, stack[at - 1]?.name);
  for (let i = 0; i < bare.length; i++) {
    const { t, line: at } = bare[i];
    if (t === '{' || t === '[') {
      const inArray = stack.at(-1)?.array;
      const name = bare[i - 1]?.t === ':' ? JSON.parse(bare[i - 2].t) : undefined;
      stack.push({ array: t === '[', key: inArray ? '[]' : key, name });
      key = undefined;
    } else if (t === '}' || t === ']') {
      const done = stack.pop();
      if (done.nameAt && stack.at(-1)?.array && (done.valued || settingsList(stack.length - 1))) out.leave(done.nameAt);
    } else if (t.startsWith('"') && bare[i + 1]?.t === ':') {
      const name = JSON.parse(t);
      const parents = open();
      key = isName(name) && !parents.includes(null) ? name : null;
      if (key === null) out.leave(at);
      else out.add([...parents, name]);
      if (name === 'name' && stack.length) stack.at(-1).nameAt = at;
      if ((name === 'value' || name === 'valueFrom') && stack.length) stack.at(-1).valued = true;
    } else if (t !== ':' && t !== ',' && stack.at(-1)?.array && (settingsList(stack.length - 1) || (t.startsWith('"') && ENTRY.test(t.slice(1))))) {
      out.leave(at);
    }
  }
}

// ---------------------------------------------------------------- YAML

/** The line (from 1) of an offset in the text, without reading the text again each time. */
function lineFinder(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

class NoYamlReader extends Error {}

function yamlParser() {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  try {
    return createRequire(path.join(root, 'packages', 'job-config', 'package.json'))('yaml');
  } catch {
    throw new NoYamlReader();
  }
}

function readYaml(text, lines, out) {
  const YAML = yamlParser();
  const line = lineFinder(text);
  const lineOf = (node) => line(node?.range?.[0] ?? 0);
  let docs;
  try {
    docs = [YAML.parseAllDocuments(text, { uniqueKeys: false, logLevel: 'silent' })].flat();
  } catch {
    return out.damaged(lines);
  }
  // A tag this reader does not know (!secret, !reset) says nothing about where a name ends.
  const damaged = (d) => d.errors?.length || d.warnings?.some((w) => w.code !== 'TAG_RESOLVE_FAILED');
  if (docs.some(damaged)) return out.damaged(lines);
  // Whether settings stand anywhere below a node, aliases followed. Each node is looked at once, and
  // one that is still being looked at (an alias inside itself) adds nothing.
  const found = new Map();
  const holds = (node, doc) => {
    const target = YAML.isAlias(node) ? targets.get(node) : node;
    if (!YAML.isCollection(target)) return false;
    if (!found.has(target)) {
      found.set(target, false);
      found.set(target, target.items.some((item) => {
        if (YAML.isPair(item)) return holds(item.value, doc);
        if (YAML.isScalar(item)) return typeof item.value === 'string' && ENTRY.test(item.value);
        return isSetting(item) || holds(item, doc);
      }));
    }
    return found.get(target);
  };
  const keyed = (map, name) => map.items.find((p) => p.key?.value === name);
  const isSetting = (node) => YAML.isMap(node) && Boolean(keyed(node, 'name') && (keyed(node, 'value') || keyed(node, 'valueFrom')));
  let doc;
  // What each alias stands for, found in one pass over its document: the library's own lookup reads
  // the document again for every use.
  let targets;
  const resolveAll = () => {
    const anchors = new Map();
    targets = new Map();
    YAML.visit(doc, {
      Node(_, node) {
        if (YAML.isAlias(node)) targets.set(node, anchors.get(node.source));
        else if (node.anchor) anchors.set(node.anchor, node);
      },
    });
  };
  // parts is null below a key that was left out: every name there is counted, none printed.
  const walk = (node, parts, parent, grandparent) => {
    if (YAML.isAlias(node)) {
      // Counted where it is used; what it stands for is printed, if at all, at its anchor.
      if (holds(node, doc)) out.leave(lineOf(node));
    } else if (YAML.isMap(node)) {
      for (const pair of node.items) {
        const { key, value } = pair;
        if (key?.value === '<<') {
          walk(value, null);
          continue;
        }
        const oneLine = YAML.isScalar(key) && key.range && !text.slice(key.range[0], key.range[1]).includes('\n');
        // '? abc' and {abc} are a name without a value, or just as well a value without a name.
        if (parts === null || !oneLine || !isName(key.value) || value == null) {
          out.leave(lineOf(key));
          walk(value, null);
          continue;
        }
        out.add([...parts, key.value]);
        walk(value, [...parts, key.value], key.value, parent);
      }
    } else if (YAML.isSeq(node)) {
      const list = isSettingsList(parent, grandparent);
      for (const item of node.items) {
        if (YAML.isAlias(item)) {
          if (holds(item, doc) || isSetting(targets.get(item)) || list) out.leave(lineOf(item));
        } else if (YAML.isMap(item) || YAML.isSeq(item)) {
          // Kubernetes: the name of a setting is the value of "name".
          const named = YAML.isMap(item) && (list || isSetting(item)) && keyed(item, 'name');
          if (named) out.leave(lineOf(named.key));
          walk(item, parts && [...parts, '[]']);
        } else {
          // A list item is a value. In a compose "environment" list it starts with the name.
          const entry = typeof item?.value === 'string' ? ENTRY.exec(item.value) : null;
          const rest = entry && item.value.slice(entry[0].length);
          if (parts && parent === 'environment' && entry && rest && !rest.startsWith('=') && isName(entry[1])) out.add([...parts, entry[1]]);
          else if (entry || list) out.leave(lineOf(item));
        }
      }
    }
  };
  for (doc of docs) {
    if (doc.contents == null) continue;
    resolveAll();
    if (YAML.isMap(doc.contents) || YAML.isSeq(doc.contents)) walk(doc.contents, []);
    else out.unsure(lines, 0);
  }
}

// ---------------------------------------------------------------- TOML

// A strict reader: it follows just enough of TOML to know where every value ends. Anything it does
// not expect means a string or bracket may be open, so the file then gives no names.
function readToml(text, lines, out) {
  let i = 0;
  const take = (re) => {
    re.lastIndex = i;
    const m = re.exec(text);
    if (m) i = re.lastIndex;
    return m?.[0];
  };
  const fail = () => { throw new Error('unreadable'); };
  const space = () => take(/[ \t]*/y);
  const blank = () => take(/(?:\s+|#[^\n]*)*/y);
  const string = () => take(/"""(?:\\[\s\S]|(?!""")[^\\])*"""(?:""?(?!"))?|'''(?:(?!''')[\s\S])*'''(?:''?(?!'))?|"(?!")(?:\\[^\n]|[^"\\\n])*"|""|'[^'\n]*'/y);
  const dotted = () => {
    const parts = [];
    do {
      space();
      const part = take(/[A-Za-z0-9_-]+|"(?:\\[^\n]|[^"\\\n])*"|'[^'\n]*'/y) ?? fail();
      parts.push(/^["']/.test(part) ? part.slice(1, -1) : part);
      space();
    } while (take(/\./y));
    return parts;
  };
  const lineAt = lineFinder(text);
  const record = (parts, at) => {
    const ok = parts !== null && parts.every((p) => p === '[]' || isName(p));
    if (ok) out.add(parts);
    else out.leave(lineAt(at));
    return ok ? parts : null;
  };
  // A table that is an entry of a list and has "name" and "value": that name is a value.
  const count = (entry) => {
    if (entry?.name && (entry.value || entry.settings)) out.leave(entry.name);
  };
  // path: the keys as written, also below one that was left out. list: the value is an entry of a
  // list, and of a list of settings.
  const value = (parts, depth, path, list) => {
    if (depth > 30) fail();
    const from = i;
    const found = string();
    if (found !== undefined) {
      if (list && (list.settings || ENTRY.test(found.replace(/^["']+\s*/, '')))) out.leave(lineAt(from));
      return;
    }
    if (take(/\[/y)) {
      const inner = { settings: isSettingsList(path.at(-1), path.at(-2)) };
      for (;;) {
        blank();
        if (take(/\]/y)) return;
        value(parts && [...parts, '[]'], depth + 1, path, inner);
        blank();
        if (!take(/,/y)) return void (take(/\]/y) ?? fail());
      }
    }
    if (take(/\{/y)) {
      const entry = list ? { settings: list.settings } : null;
      for (;;) {
        blank();
        if (take(/\}/y)) return count(entry);
        pair(parts, depth + 1, entry, path);
        blank();
        if (!take(/,/y)) {
          take(/\}/y) ?? fail();
          return count(entry);
        }
      }
    }
    if (list?.settings) out.leave(lineAt(from));
    take(/true\b|false\b|[+-]?(?:inf|nan)\b|\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:[Zz]|[+-]\d\d:\d\d)?)?|\d\d:\d\d(?::\d\d(?:\.\d+)?)?|0x[0-9A-Fa-f_]+|0o[0-7_]+|0b[01_]+|[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?/y) ?? fail();
  };
  const pair = (table, depth, entry, above) => {
    const at = i;
    const key = dotted();
    take(/=/y) ?? fail();
    space();
    if (entry && key.length === 1 && key[0] === 'name') entry.name = lineAt(at);
    if (entry && key.length === 1 && (key[0] === 'value' || key[0] === 'valueFrom')) entry.value = true;
    const full = record(table && [...table, ...key], at);
    value(full, depth, [...above, ...key]);
  };
  let table = [];
  let header = []; // the keys of the current table as written
  let entry = null; // of the [[...]] table being read
  try {
    for (blank(); i < text.length; blank()) {
      const start = i;
      const bracket = take(/\[\[?/y);
      if (bracket) {
        count(entry);
        const key = dotted();
        header = key;
        entry = bracket === '[[' ? { settings: isSettingsList(key.at(-1), key.at(-2)) } : null;
        take(bracket === '[[' ? /\]\]/y : /\]/y) ?? fail();
        table = record(bracket === '[[' ? [...key, '[]'] : key, start);
      } else {
        pair(table, 0, entry, header);
      }
      space();
      take(/#[^\n]*/y);
      if (i < text.length) take(/\n/y) ?? fail();
    }
    count(entry);
  } catch {
    out.damaged(lines);
  }
}

// ---------------------------------------------------------------- the tool

export function formatOf(file) {
  const base = path.basename(file).toLowerCase();
  // The extension first: .env.yaml is YAML.
  const known = { '.json': 'json', '.jsonc': 'json', '.yaml': 'yaml', '.yml': 'yaml', '.toml': 'toml' }[path.extname(base)];
  if (known) return known;
  return base === '.env' || base.startsWith('.env.') || base.endsWith('.env') ? 'env' : null;
}

/** { names, left, damagedFrom?, reason? }: the names found and how many lines were left out; or,
 *  for a damaged or doubtful file, no names, the first such line and why. */
export function settingNames(source, format) {
  const out = collector();
  const text = source.replace(/^\uFEFF/, '').replace(format === 'env' ? /\r\n/g : /\r\n?/g, '\n');
  const lines = text.split('\n');
  // A null byte or a broken character: not the text this tool can judge.
  if (/[\u0000\uFFFD]/.test(text)) out.damaged(lines, 0, 'it is not plain text');
  else if (format === 'env') readEnv(lines, out);
  else if (format === 'json') readJson(text, lines, out);
  else if (format === 'yaml') readYaml(text, lines, out);
  else if (format === 'toml') readToml(text, lines, out);
  else throw new Error('unknown format');
  return out.result();
}

function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return bytes.toString('utf8');
}

export function main(argv, { log = console.log, error = console.error } = {}) {
  try {
    if (argv.includes('--help') || argv.includes('-h')) {
      log(help);
      return 0;
    }
    const args = [...argv];
    let format;
    const at = args.indexOf('--format');
    if (at >= 0) format = args.splice(at, 2)[1];
    // The arguments are not repeated: a value pasted by mistake must not come back.
    if (args.length !== 1 || args[0].startsWith('-') || (at >= 0 && !FORMATS.includes(format))) {
      error('wrong call; see: dodd setting-names --help');
      return 2;
    }
    format ??= formatOf(args[0]);
    if (!format) {
      error('the file name does not say the format; add --format env|json|yaml|toml');
      return 2;
    }
    const stat = fs.statSync(args[0]);
    if (!stat.isFile() || stat.size > MAX_BYTES) {
      error('cannot read the file: not a plain file, or larger than 2 MB');
      return 1;
    }
    const { names, left, damagedFrom, reason } = settingNames(decode(fs.readFileSync(args[0])), format);
    for (const name of names) log(name);
    const damage = damagedFrom ? `no name is given, line ${damagedFrom} is in doubt: ${reason}; ` : '';
    log(`# ${names.length} names; ${damage}${left} ${left === 1 ? 'line' : 'lines'} left out`);
    return 0;
  } catch (e) {
    // Never the error itself: parser and file errors quote what they read.
    error(e instanceof NoYamlReader ? 'the YAML reader is not installed; install the packages of the core' : 'cannot read the file');
    return 1;
  }
}
