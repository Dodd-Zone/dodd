// GET /today, an old name of the start page. A row in lib/redirects.mjs can take its place: { from: "/today", to: "/" }.
export const GET = (req: Request) => new Response(null, { status: 307, headers: { Location: `/${new URL(req.url).search}` } });
