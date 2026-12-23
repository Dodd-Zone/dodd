/** A browser's own words for "no answer" are "Failed to fetch" and the like. */
export const whyNot = (err: unknown): string => (err instanceof TypeError ? "The dashboard did not answer. Check the connection, then try again." : (err as Error).message);
