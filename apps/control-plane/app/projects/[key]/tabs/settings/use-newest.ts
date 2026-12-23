import { useState } from "react";

/** Something as it was read at `readAt`, the server's ISO time from before the reading began. */
export interface Dated { readAt: string }

/** What the page has read, or what a save here answered, whichever was read later. A reading of the page that began before the save may arrive after it. */
export function useNewest<T extends Dated>(read: T): [T, (own: T) => void] {
  const [own, setOwn] = useState<T | null>(null);
  return [own && own.readAt >= read.readAt ? own : read, setOwn];
}
