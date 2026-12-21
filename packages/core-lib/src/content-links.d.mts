export function markdownTargets(text: string): IterableIterator<string>;
export function wikiLinkTargets(text: string): IterableIterator<string>;
export function rewriteMarkdownTargets(text: string, rewrite: (target: string) => string): string;
export function relativeMarkdownTarget(target: string, from: string): { file: string; tail: string; resolved: string } | undefined;
