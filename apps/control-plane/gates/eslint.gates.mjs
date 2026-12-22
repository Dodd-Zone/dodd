// The ESLint half of the dashboard gates (gates/README.md): only these bans, no recommended set.
// The name is deliberately not eslint.config.*, so `next build` does not start linting with it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import parser from '@typescript-eslint/parser';

const here = path.dirname(fileURLToPath(import.meta.url));
const { code, legacy } = JSON.parse(fs.readFileSync(path.join(here, 'policy.json'), 'utf8'));

const legacyClass = `/(?:^|\\s)(?:(?:${legacy.prefixes.join('|')})-|(?:${legacy.classes.join('|')})(?![\\w-]))/`;
const rawColour = '/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\\w-])|(?:rgba?|hsla?|hwb|oklab|oklch|lab|lch)\\(/';
const inClassName = "JSXAttribute[name.name='className']";
const inColourAttribute = `JSXAttribute[name.name=/^(?:${code.colourAttributes.join('|')})$/]`;

/** A rule that reports every node one of the selectors matches. One rule per ban, so each has its own count. */
const ban = (message, selectors) => ({
  meta: { type: 'problem', schema: [] },
  create: (context) => Object.fromEntries(selectors.map((selector) => [selector, (node) => context.report({ node, message })])),
});

const controls = Object.fromEntries(
  code.rawElements.map((name) => [
    `raw-${name}`,
    ban(`Raw <${name}>: use the component from components/ui.`, [
      `JSXOpeningElement[name.name='${name}']`,
      `CallExpression[callee.name='createElement'][arguments.0.value='${name}']`,
    ]),
  ]),
);

const rules = {
  ...controls,
  'legacy-class': ban('Legacy class family: use a component from components/ui or @dodd/ui.', [
    `${inClassName} Literal[value=${legacyClass}]`,
    `${inClassName} TemplateElement[value.raw=${legacyClass}]`,
  ]),
  'raw-colour': ban('Raw colour: use a token (var(--...)).', [
    `${inColourAttribute} Literal[value=${rawColour}]`,
    `${inColourAttribute} TemplateElement[value.raw=${rawColour}]`,
  ]),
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
      'no-restricted-imports': ['error', { patterns: [{ group: code.bannedImports, message: 'The old Inspector: use RegisterInspector.' }] }],
    },
  },
  { files: code.uiDirs, rules: Object.fromEntries(Object.keys(controls).map((name) => [`dodd/${name}`, 'off'])) },
];
