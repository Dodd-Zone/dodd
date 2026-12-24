#!/usr/bin/env node
// Which settings a file has, without their values: for .env, compose, JSON, YAML and TOML files.
//
// The rule that shapes the whole file: nothing from the input is printed unless it is certainly a
// name. A file that does not parse gives no names; a line or key the tool is unsure about is left
// out and counted. No message ever carries text from the file, a parser error or the arguments.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';

export const help = `Prints the names of the settings in a file, never a value.

  dodd setting-names <file> [--format env|json|yaml|toml]

The format follows the file name (.env, *.env, .env.*, .json, .jsonc, .yaml, .yml, .toml);
--format names it for any other file. A nested name is printed as a.b.c, a name inside a
list as a[].b. In a compose file the names of "environment: [ NAME=value ]" are printed too.

What it is not sure about is left out, and the last line says how many lines that were:
a name that looks like a key, token or password, an "environment" entry without "=",
a line it cannot read.
A JSON, YAML or TOML file that does not parse gives no names at all. In an env file
everything from the first line it cannot read is left out. The last line then says from which
line on the file is damaged: the names above it are not the whole file.

A secret that stands where a name belongs and looks like an ordinary word is printed:
the tool cannot tell those apart.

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
  let damagedFrom; // the first line of the part that could not be read
  return {
    add: (parts) => names.add(parts.join('.').replaceAll('.[]', '[]')),
    leave: (line) => left.add(line),
    leaveRest(lines, from) {
      for (let i = from; i < lines.length; i++) {
        if (!/\S/.test(lines[i]) || /^\s*#/.test(lines[i])) continue;
        damagedFrom ??= i + 1;
        left.add(i + 1);
      }
    },
    /** A file that does not parse: no name from it can be trusted. */
    nothing(lines) {
      names.clear();
      this.leaveRest(lines, 0);
    },
    result: () => ({ names: [...names], left: left.size, ...(damagedFrom && { damagedFrom }) }),
  };
}

// ---------------------------------------------------------------- env

/** The index of the quote that closes a string opened before `from`, or -1. */
function closing(line, from, quote) {
  for (let i = from; i < line.length; i++) {
    if (line[i] === '\\' && quote !== "'") i++;
    else if (line[i] === quote) return i;
  }
  return -1;
}

function readEnv(lines, out) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(#.*)?$/.test(line)) continue;
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*=(.*)$/.exec(line);
    // Mixed case without a separator is how a line of base64 looks, padding and all.
    if (!m || m[2].startsWith('=')) return out.leaveRest(lines, i);
    const [, name, raw] = m;
    const value = raw.trim();
    const known = isName(name) && (/^[A-Z0-9_.-]+$|^[a-z0-9_.-]+$|[_.-]/.test(name) || (value !== '' && /^[a-z]+(?:[A-Z][a-z]+)+$/.test(name)));
    if (!known) return out.leaveRest(lines, i);
    // Nothing behind '=' is also how a padded line of base64 ends.
    if (value === '' && !/^[A-Z0-9_.-]+$|[_.-]/.test(name)) {
      out.leave(i + 1);
      continue;
    }
    const quote = /^["'`]/.test(value) ? value[0] : '';
    if (quote) {
      let at = closing(value, 1, quote);
      let j = i;
      let tail = at < 0 ? '' : value.slice(at + 1);
      while (at < 0 && ++j < lines.length) {
        at = closing(lines[j], 0, quote);
        if (at >= 0) tail = lines[j].slice(at + 1);
      }
      // An open quote, or text behind the closing one: where the value ends is a guess.
      if (at < 0 || !/^(\s+#.*|\s*)$/.test(tail)) return out.leaveRest(lines, i);
      out.add([name]);
      i = j;
    } else if (value.includes('-----BEGIN')) {
      out.add([name]);
      let end = i;
      while (end < lines.length && !lines[end].includes('-----END')) end++;
      if (end === lines.length) return out.leaveRest(lines, i + 1);
      i = end;
    } else if (/^[[{(<]/.test(value) && !/[\]})>](\s+#.*)?$/.test(value)) {
      out.add([name]);
      return out.leaveRest(lines, i + 1);
    } else {
      out.add([name]);
      while (i < lines.length - 1 && /\\\s*$/.test(lines[i])) i++;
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
    return out.leaveRest(lines, 0);
  }
  // The file is valid JSON from here on: a string followed by ':' is a key and nothing else.
  const stack = []; // one entry per open { or [ : the path part it adds, or null for "left out"
  let key;
  const open = () => stack.filter((s) => s.key !== undefined).map((s) => s.key);
  for (let i = 0; i < bare.length; i++) {
    const { t, line: at } = bare[i];
    if (t === '{' || t === '[') {
      const inArray = stack.at(-1)?.array;
      stack.push({ array: t === '[', key: inArray ? '[]' : key });
      key = undefined;
    } else if (t === '}' || t === ']') {
      stack.pop();
    } else if (t.startsWith('"') && bare[i + 1]?.t === ':') {
      const name = JSON.parse(t);
      const parents = open();
      key = isName(name) && !parents.includes(null) ? name : null;
      if (key === null) out.leave(at);
      else out.add([...parents, name]);
    }
  }
}

// ---------------------------------------------------------------- YAML

function yamlParser() {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  return createRequire(path.join(root, 'packages', 'job-config', 'package.json'))('yaml');
}

function readYaml(text, lines, out) {
  const YAML = yamlParser();
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineOf = (node) => {
    const offset = node?.range?.[0] ?? 0;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  let docs;
  try {
    docs = [YAML.parseAllDocuments(text, { uniqueKeys: false, logLevel: 'silent' })].flat();
  } catch {
    return out.leaveRest(lines, 0);
  }
  // A tag this reader does not know (!secret, !reset) says nothing about where a name ends.
  const damaged = (d) => d.errors?.length || d.warnings?.some((w) => w.code !== 'TAG_RESOLVE_FAILED');
  if (docs.some(damaged)) return out.leaveRest(lines, 0);
  const walk = (node, parts, parent) => {
    if (YAML.isMap(node)) {
      for (const pair of node.items) {
        const { key, value } = pair;
        if (key?.value === '<<') continue;
        const oneLine = YAML.isScalar(key) && key.range && !text.slice(key.range[0], key.range[1]).includes('\n');
        // {abc} in braces is a name without a value, or just as well a value without a name.
        if (!oneLine || !isName(key.value) || (node.flow && value == null)) {
          out.leave(lineOf(key));
          continue;
        }
        out.add([...parts, key.value]);
        walk(value, [...parts, key.value], key.value);
      }
    } else if (YAML.isSeq(node)) {
      for (const item of node.items) {
        if (YAML.isMap(item) || YAML.isSeq(item)) walk(item, [...parts, '[]']);
        else {
          // A list item is a value. In a compose "environment" list it starts with the name.
          if (parent !== 'environment') continue;
          const entry = typeof item?.value === 'string' ? /^([A-Za-z_][A-Za-z0-9_.-]*)=(?!=)/.exec(item.value) : null;
          if (entry && isName(entry[1])) out.add([...parts, entry[1]]);
          else out.leave(lineOf(item));
        }
      }
    }
  };
  for (const doc of docs) {
    if (doc.contents == null) continue;
    if (YAML.isMap(doc.contents) || YAML.isSeq(doc.contents)) walk(doc.contents, []);
    else out.leaveRest(lines, 0);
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
  const lineAt = (at) => text.slice(0, at).split('\n').length;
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
    out.nothing(lines);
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

/** { names, left, damagedFrom? }: the names found, how many lines were left out, and from which
 *  line on the file could not be read. */
export function settingNames(source, format) {
  const out = collector();
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  // A null byte or a broken character: not the text this tool can judge.
  if (/[\u0000\uFFFD]/.test(text)) out.leaveRest(lines, 0);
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
    const { names, left, damagedFrom } = settingNames(decode(fs.readFileSync(args[0])), format);
    for (const name of names) log(name);
    const damage = damagedFrom ? `the file is damaged from line ${damagedFrom} on; ` : '';
    log(`# ${names.length} names; ${damage}${left} ${left === 1 ? 'line' : 'lines'} left out`);
    return 0;
  } catch {
    // Never the error itself: parser and file errors quote what they read.
    error('cannot read the file');
    return 1;
  }
}

if (isMainModule(import.meta.url)) process.exitCode = main(process.argv.slice(2));
