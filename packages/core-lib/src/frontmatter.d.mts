export interface FrontmatterParts {
  open: string;
  yaml: string;
  close: string;
  body: string;
  language: string;
}
export class UnsafeFrontmatterError extends Error {
  constructor(language: string);
  readonly language: string;
}
export const HEADER_TOO_LARGE: string;
export class HeaderTooLargeError extends Error {}
export function isHeaderTooLarge(raw: string): boolean;
export function splitFrontmatter(raw: string): FrontmatterParts | null;
export function readData(parts: FrontmatterParts, timestamps?: boolean): unknown;
export function parseFrontmatter(raw: string): { data: Record<string, any>; content: string };
export function headerDocument(text: string): import("yaml").Document.Parsed;
export function joinFrontmatter(header: string, body: string): string;
export function stringifyFrontmatter(content: string, data: object): string;
export function patchFrontmatter(raw: string, updates: Record<string, unknown>, quoteStrings?: boolean): string;
