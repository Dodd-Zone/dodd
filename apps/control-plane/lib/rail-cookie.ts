// Whether the menu is collapsed, kept in a cookie: the layout reads it for the first HTML, so the menu has its
// width before any script runs. It holds one word and nothing about the owner.

const YEAR_S = 31_536_000;

export const RAIL_COOKIE = "dodd.rail";
export const isCollapsed = (value: string | undefined): boolean => value === "collapsed";
/** What to write to document.cookie. */
export const railCookie = (collapsed: boolean): string => `${RAIL_COOKIE}=${collapsed ? "collapsed" : "expanded"}; path=/; max-age=${YEAR_S}; samesite=lax`;
