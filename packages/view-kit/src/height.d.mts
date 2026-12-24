/** What watchHeight asks of the document. The dashboard gives one that no element of the document can stand in for. */
export type WatchedDocument = Pick<Document, "documentElement" | "body" | "styleSheets" | "querySelectorAll" | "addEventListener">;

/** Says how tall the framed document is, now and after each change. Gives back what ends it. */
export function watchHeight(window: Window, document: WatchedDocument, say: (height: number, fills: boolean) => void, most?: number): () => void;
