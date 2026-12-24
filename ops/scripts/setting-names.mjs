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
"NAME=value", a line swallowed after a backslash or inside a key block.

A damaged file gives no name at all, in all four formats; the last line says that it is
damaged and, for an env file, from which line. In an env file, a value that opens a quote,
a bracket, $( or << and does not close it on its line ends the reading: the names up to
there are printed, and the rest is left out.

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

// ---------------------------------------------------------------- collecting

function collector() {
  const names = new Set();
  const left = new Set();
  let damagedFrom; // damaged: no name is given
  let unsureFrom; // the names above this line stand, the rest is left out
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
    /** The names up to here stand; from line index `from` on nothing is certain. */
    unsure(lines, from) {
      unsureFrom ??= leaveRest(lines, from);
    },
    /** The file is damaged at line index `at`: no name from it can be trusted. */
    damaged(lines, at = 0) {
      names.clear();
      leaveRest(lines, 0);
      damagedFrom ??= at + 1;
    },
    result: () => ({
      names: [...names],
      left: left.size,
      ...(damagedFrom && { damagedFrom }),
      ...(!damagedFrom && unsureFrom && { unsureFrom }),
    }),
  };
}

// ---------------------------------------------------------------- env

/** The index of the quote that closes a string opened before `from`, or -1. */
function closing(line, from, quote) {
  for (let i = from; i < line.length; i++) {
    if (line[i] === '\\' && quote !== "'") i++;
    else if (line[i] === (quote === '"$' ? "'" : quote)) return i;
  }
  return -1;
}

/** What an unquoted value leaves open at its end: 'open', 'stray' (a lone closing quote), or
 *  nothing, and then 'comment' when it ends in one. */
function leftOpen(value) {
  const closers = [];
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '\\') i++;
    else if (c === '#' && /\s/.test(value[i - 1] ?? '')) return closers.length ? 'open' : 'comment';
    else if (c === '"' || c === "'" || c === '`') {
      // $'...' knows escapes, '...' does not.
      const at = closing(value, i + 1, c === "'" && value[i - 1] === '$' ? '"$' : c);
      if (at < 0) return i === value.length - 1 && i > 0 && !/[=$(]/.test(value[i - 1]) ? 'stray' : 'open';
      i = at;
    } else if (c === '$' && (value[i + 1] === '(' || value[i + 1] === '{')) {
      closers.push(value[++i] === '(' ? ')' : '}');
    } else if (c === closers.at(-1)) closers.pop();
    else if (c === '<' && value[i + 1] === '<') return 'open';
  }
  return closers.length ? 'open' : '';
}

function readEnv(lines, out) {
  let goesOn = false; // the line above holds an unquoted value that this one could belong to
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(#.*)?$/.test(line)) {
      goesOn = false;
      continue;
    }
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*=(.*)$/.exec(line);
    // No assignment, or the padding of a line of base64: a value has run over its line.
    if (!m || m[2].startsWith('=')) return out.damaged(lines, i);
    const [, name, raw] = m;
    let value = raw.trim();
    if (!isName(name)) return out.unsure(lines, i);
    if (value === '') {
      // Nothing behind '=' is also how the last line of a broken value looks.
      if (goesOn || !/^[A-Z0-9_.-]+$|[_.-]/.test(name)) out.leave(i + 1);
      else out.add([name]);
      continue;
    }
    goesOn = false;
    const quote = /^["'`]/.test(value) ? value[0] : '';
    if (quote) {
      let at = closing(value, 1, quote);
      let closingLine = value;
      let j = i;
      while (at < 0 && ++j < lines.length) {
        closingLine = lines[j];
        at = closing(closingLine, 0, quote);
      }
      // An open quote, or text behind the closing one: the file is damaged.
      if (at < 0 || !/^(\s+#.*|\s*)$/.test(closingLine.slice(at + 1))) return out.damaged(lines, i);
      // A value that ends where the next one opens ('NAME="') has lost its own closing quote.
      if (j > i && /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=\s*$/.test(closingLine.slice(0, at))) return out.damaged(lines, i);
      out.add([name]);
      i = j;
      // A shell reads \' inside single quotes otherwise than a dotenv reader.
      if (quote === "'" && closingLine[at - 1] === '\\') return out.unsure(lines, i + 1);
    } else if (value.includes('-----BEGIN')) {
      out.add([name]);
      if (value.includes('-----END')) continue;
      let end = i + 1;
      while (end < lines.length && !/-----(BEGIN|END)/.test(lines[end])) end++;
      if (!lines[end]?.includes('-----END') || lines[end].includes('-----BEGIN')) return out.damaged(lines, i);
      while (i < end) if (/\S/.test(lines[++i])) out.leave(i + 1);
    } else {
      out.add([name]);
      // A backslash at the end takes the next line into the value; it is counted as left out.
      // A comment takes nothing with it.
      while (leftOpen(value) !== 'comment' && i < lines.length - 1 && /\\\s*$/.test(lines[i])) {
        i++;
        if (/\S/.test(lines[i])) out.leave(i + 1);
        value = value.replace(/\\$/, '') + lines[i].trimEnd();
      }
      const open = leftOpen(value);
      if (open === 'stray') return out.damaged(lines, i);
      if ((open && open !== 'comment') || (/^[[{(<]/.test(value) && !/[\]})>](\s+#.*)?$/.test(value))) return out.unsure(lines, i + 1);
      goesOn = true;
    }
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
  // A list of settings ("environment", a Kubernetes "env", "build": { "args" }) holds names
  // inside values: not printed, so counted.
  const settingsList = (at) => {
    const list = stack[at];
    return list?.array && (list.name === 'environment' || list.name === 'env' || (list.name === 'args' && stack[at - 1]?.name === 'build'));
  };
  for (let i = 0; i < bare.length; i++) {
    const { t, line: at } = bare[i];
    if (t === '{' || t === '[') {
      const inArray = stack.at(-1)?.array;
      const name = bare[i - 1]?.t === ':' ? JSON.parse(bare[i - 2].t) : undefined;
      stack.push({ array: t === '[', key: inArray ? '[]' : key, name });
      key = undefined;
    } else if (t === '}' || t === ']') {
      stack.pop();
    } else if (t.startsWith('"') && bare[i + 1]?.t === ':') {
      const name = JSON.parse(t);
      const parents = open();
      key = isName(name) && !parents.includes(null) ? name : null;
      if (key === null) out.leave(at);
      else out.add([...parents, name]);
      if (name === 'name' && settingsList(stack.length - 2)) out.leave(at);
    } else if (t.startsWith('"') && settingsList(stack.length - 1)) {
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
  // parts is null below a key that was left out: every name there is counted, none printed.
  const walk = (node, parts, parent, grandparent) => {
    if (YAML.isMap(node)) {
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
      const list = parent === 'environment' || parent === 'env' || (parent === 'args' && grandparent === 'build');
      for (const item of node.items) {
        if (YAML.isMap(item) || YAML.isSeq(item)) {
          // Kubernetes: the name of a setting is the value of "name".
          const named = list && YAML.isMap(item) && item.items.find((p) => p.key?.value === 'name');
          if (named) out.leave(lineOf(named.key));
          walk(item, parts && [...parts, '[]']);
        } else if (list) {
          // A list item is a value. In a compose "environment" list it starts with the name.
          const entry = parent === 'environment' && typeof item?.value === 'string'
            ? /^([A-Za-z_][A-Za-z0-9_.-]*)=(?!=)[\s\S]/.exec(item.value) : null;
          if (parts && entry && isName(entry[1])) out.add([...parts, entry[1]]);
          else out.leave(lineOf(item));
        }
      }
    }
  };
  for (const doc of docs) {
    if (doc.contents == null) continue;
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
  const value = (parts, depth) => {
    if (depth > 30) fail();
    if (string() !== undefined) return;
    if (take(/\[/y)) {
      for (;;) {
        blank();
        if (take(/\]/y)) return;
        value(parts && [...parts, '[]'], depth + 1);
        blank();
        if (!take(/,/y)) return void (take(/\]/y) ?? fail());
      }
    }
    if (take(/\{/y)) {
      for (;;) {
        blank();
        if (take(/\}/y)) return;
        pair(parts, depth + 1);
        blank();
        if (!take(/,/y)) return void (take(/\}/y) ?? fail());
      }
    }
    take(/true\b|false\b|[+-]?(?:inf|nan)\b|\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:[Zz]|[+-]\d\d:\d\d)?)?|\d\d:\d\d(?::\d\d(?:\.\d+)?)?|0x[0-9A-Fa-f_]+|0o[0-7_]+|0b[01_]+|[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?/y) ?? fail();
  };
  const pair = (table, depth) => {
    const at = i;
    const key = dotted();
    take(/=/y) ?? fail();
    space();
    const full = record(table && [...table, ...key], at);
    value(full, depth);
  };
  let table = [];
  try {
    for (blank(); i < text.length; blank()) {
      const start = i;
      const bracket = take(/\[\[?/y);
      if (bracket) {
        const key = dotted();
        take(bracket === '[[' ? /\]\]/y : /\]/y) ?? fail();
        table = record(bracket === '[[' ? [...key, '[]'] : key, start);
      } else {
        pair(table, 0);
      }
      space();
      take(/#[^\n]*/y);
      if (i < text.length) take(/\n/y) ?? fail();
    }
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

/** { names, left, damagedFrom?, unsureFrom? }: the names found, how many lines were left out,
 *  where the file is damaged (then there are no names), or from which line on it was not read. */
export function settingNames(source, format) {
  const out = collector();
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  // A null byte or a broken character: not the text this tool can judge.
  if (/[\u0000\uFFFD]/.test(text)) out.damaged(lines);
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
    const { names, left, damagedFrom, unsureFrom } = settingNames(decode(fs.readFileSync(args[0])), format);
    for (const name of names) log(name);
    const damage = damagedFrom ? `the file is damaged from line ${damagedFrom} on, so no name is given; `
      : unsureFrom ? `not sure from line ${unsureFrom} on; ` : '';
    log(`# ${names.length} names; ${damage}${left} ${left === 1 ? 'line' : 'lines'} left out`);
    return 0;
  } catch (e) {
    // Never the error itself: parser and file errors quote what they read.
    error(e instanceof NoYamlReader ? 'the YAML reader is not installed; install the packages of the core' : 'cannot read the file');
    return 1;
  }
}
