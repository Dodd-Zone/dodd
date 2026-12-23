/** Where a stream stands on its roadmap's page: the id of its section, and the end of an address that leads there. */
export const streamAnchor = (stream: string): string => `stream-${stream.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
