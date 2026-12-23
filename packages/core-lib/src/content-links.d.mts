export function markdownTargets(text: string): IterableIterator<string>;
export function wikiLinkTargets(text: string): IterableIterator<string>;
export function onlyTitleAt(text: string, at: number): boolean;
export function rewriteMarkdownTargets(text: string, rewrite: (target: string, form: { angle: boolean }) => string): string;
export function relativeMarkdownTarget(target: string, from: string): { file: string; tail: string; resolved: string } | undefined;
