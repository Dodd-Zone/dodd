// Text and files for Windows PowerShell. update.mjs keeps its own copy of both: it also runs as a lone file.
import fs from 'node:fs';

/** A PowerShell string literal. PowerShell takes the typographic quotes for an apostrophe too, so each one is doubled. */
export const psQuote = (s) => `'${s.replace(/['\u2018-\u201b]/g, '$&$&')}'`;

/** Windows PowerShell reads a file without a BOM in the PC's own code page, so other letters are lost. */
export const writePsFile = (file, script) => fs.writeFileSync(file, `\ufeff${script}`);
