// The Stylelint half of the dashboard gates (gates/README.md): only the rules below, no recommended set.
// The name is deliberately not a standard config name, so no editor or build picks it up by itself.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const { css, legacy } = JSON.parse(fs.readFileSync(path.join(here, 'policy.json'), 'utf8'));

// Stylelint reads a relative path from the config's folder, so every path it gets is absolute.
const absolute = (file) => path.join(root, file).replaceAll('\\', '/');

// `.tk`-style families: any class starting `<prefix>-`, or exactly one of the listed classes.
const legacySelector = new RegExp(`\\.(?:(?:${legacy.prefixes.join('|')})-|(?:${legacy.classes.join('|')})(?![\\w-]))`);

export default {
  // Where a shared custom property may come from: the token files and the sheets that declare :root ones.
  referenceFiles: [...css.tokenFiles, ...css.referenceFiles].map(absolute),
  rules: {
    'color-no-hex': true,
    'color-named': 'never',
    'function-disallowed-list': css.colourFunctions,
    'no-unknown-custom-properties': true,
    // splitList: every selector of a list counts, so adding one to a list that already has one is new.
    'selector-disallowed-list': [[legacySelector], { splitList: true }],
  },
  overrides: [
    {
      files: css.tokenFiles.map(absolute),
      rules: { 'color-no-hex': null, 'color-named': null, 'function-disallowed-list': null },
    },
  ],
};
