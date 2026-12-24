// The ESLint half of the dashboard gates (gates/README.md): only these bans, no recommended set.
// The name is deliberately not eslint.config.*, so `next build` does not start linting with it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import parser from '@typescript-eslint/parser';

const here = path.dirname(fileURLToPath(import.meta.url));
const { code, legacy } = JSON.parse(fs.readFileSync(path.join(here, 'policy.json'), 'utf8'));

const legacyClass = new RegExp(`(?:^|\\s)(?:(?:${legacy.prefixes.join('|')})-|(?:${legacy.classes.join('|')})(?![\\w-]))`);
const rawColour = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|(?:rgba?|hsla?|hwb|oklab|oklch|lab|lch)\(/;
// The common CSS colour names; `var(--red)` does not count.
const namedColour = /(?:^|[\s(,])(?:aqua|beige|black|blue|brown|coral|crimson|cyan|fuchsia|gold|gray|green|grey|indigo|ivory|khaki|lavender|lime|magenta|maroon|navy|olive|orange|orchid|pink|plum|purple|red|salmon|silver|tan|teal|tomato|turquoise|violet|white|yellow)(?![\w-])/i;
const colourKey = /colou?r|^background|^border|^outline|shadow|^fill|^stroke/i;
const inClassName = "JSXAttribute[name.name='className']";
const inColourAttribute = `JSXAttribute[name.name=/^(?:${code.colourAttributes.join('|')})$/]`;

/** The string a Literal or a template part adds. A part after `${...}` does not start a new class or word. */
const textOf = (node) => {
  if (node.type === 'TemplateElement') return `${node.parent.quasis.indexOf(node) ? '_' : ''}${node.value.raw}`;
  return typeof node.value === 'string' ? node.value : '';
};
/** `tab === "session-log"` compares a string, it does not render it. */
const compared = (node) => node.parent.type === 'BinaryExpression' && /^[!=]==?$/.test(node.parent.operator);

/** A colour name counts only where it is the value: a colour property of `style`, or fill, stroke, stopColor. */
function isColourValue(node) {
  let child = node;
  let parent = node.parent;
  while (['ConditionalExpression', 'LogicalExpression', 'TemplateLiteral', 'BinaryExpression', 'JSXExpressionContainer'].includes(parent.type)) {
    if (parent.test === child) return false;
    child = parent;
    parent = parent.parent;
  }
  if (parent.type === 'Property') return parent.value === child && colourKey.test(parent.key.name ?? parent.key.value ?? '');
  return parent.type === 'JSXAttribute' && ['fill', 'stroke', 'stopColor'].includes(parent.name.name);
}

/** A rule that reports every node one of the selectors matches. One rule per ban, so each has its own count. */
const ban = (message, selectors) => ({
  meta: { type: 'problem', schema: [] },
  create: (context) => Object.fromEntries(selectors.map((selector) => [selector, (node) => context.report({ node, message })])),
});

const legacyClassRule = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const seen = new Set();
    const check = (node) => {
      if (seen.has(node) || compared(node) || !legacyClass.test(textOf(node))) return;
      seen.add(node);
      context.report({ node, message: 'Legacy class family: use a component from components/ui or @dodd/ui.' });
    };
    const strings = (node) => {
      if (node.type === 'Literal' || node.type === 'TemplateElement') check(node);
      for (const key of context.sourceCode.visitorKeys[node.type] ?? []) for (const child of [node[key]].flat()) if (child) strings(child);
    };
    return {
      [`${inClassName} Literal`]: check,
      [`${inClassName} TemplateElement`]: check,
      // `const cls = "..."; <a className={cls}>`: the strings of the variable's first value count too.
      [`${inClassName} Identifier`]: (id) => {
        const { type, test } = id.parent;
        if (!['JSXExpressionContainer', 'TemplateLiteral', 'ConditionalExpression'].includes(type) || test === id) return;
        for (let scope = context.sourceCode.getScope(id); scope; scope = scope.upper) {
          const variable = scope.set.get(id.name);
          if (!variable) continue;
          for (const { type: kind, node } of variable.defs) if (kind === 'Variable' && node.init) strings(node.init);
          return;
        }
      },
    };
  },
};

const rawColourRule = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const check = (node) => {
      // `url(#fade)` points at an element; it is not a colour.
      const text = textOf(node).replace(/url\([^)]*\)?/g, '');
      if (compared(node) || !(rawColour.test(text) || (namedColour.test(text) && isColourValue(node)))) return;
      context.report({ node, message: 'Raw colour: use a token (var(--...)).' });
    };
    return { [`${inColourAttribute} Literal`]: check, [`${inColourAttribute} TemplateElement`]: check };
  },
};

const controls = Object.fromEntries(
  code.rawElements.map((name) => [
    `raw-${name}`,
    ban(`Raw <${name}>: use the component from components/ui.`, [
      `JSXOpeningElement[name.name='${name}']`,
      `CallExpression[callee.name='createElement'][arguments.0.value='${name}']`,
      // Not document.createElement: that builds a DOM node outside React.
      `CallExpression[callee.object.name='React'][callee.property.name='createElement'][arguments.0.value='${name}']`,
    ]),
  ]),
);

const rules = {
  ...controls,
  'legacy-class': legacyClassRule,
  'raw-colour': rawColourRule,
  // no-restricted-imports does not see import(). \u002F is a slash, which a selector's regex cannot hold.
  'old-inspector': ban('The old Inspector: use SidePanel of @dodd/ui.', ['ImportExpression[source.value=/(?:^|\\u002F)Inspector(?:\\.[jt]sx?)?$/]']),
};

const files = code.roots.map((dir) => `${dir}/**/*.{${code.extensions.join(',')}}`);
const on = (names) => Object.fromEntries(names.map((name) => [`dodd/${name}`, 'error']));

export default [
  { ignores: code.ignores },
  {
    files,
    languageOptions: { parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    // A comment cannot switch a gate off; gates.mjs also fails a disable comment that tries.
    linterOptions: { noInlineConfig: true },
    plugins: { dodd: { rules } },
    rules: {
      ...on(Object.keys(rules)),
      'no-restricted-imports': ['error', { patterns: [{ group: code.bannedImports, message: 'The old Inspector: use SidePanel of @dodd/ui.' }] }],
    },
  },
  { files: code.uiDirs, rules: Object.fromEntries(Object.keys(controls).map((name) => [`dodd/${name}`, 'off'])) },
];
