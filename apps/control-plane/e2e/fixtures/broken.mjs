// Components that break in the browser, for the error pages (app/error.tsx, app/global-error.tsx): e2e/specs/45-error-pages.spec.mjs and the
// pictures of S10. Nothing on the server is touched.
export const IN_PAGE = "Somebody made up a mistake in this page";
export const IN_FRAME = "Somebody made up a mistake in the frame";

/** The component `name` breaks when the browser draws it, until `repair`: whatever piece of the script brings it, it comes changed. Call what
 *  this gives before the page is opened. */
export const broken = (name, text) => (page) => page.addInitScript(([name, text]) => {
  const changed = new WeakSet();
  const all = (self.webpackChunk_N_E = []);
  let { push } = all;
  // The app puts its own `push` in this place, and keeps the one that it finds there.
  Object.defineProperty(all, "push", {
    set: (own) => { push = own; },
    get: () => { const now = push; return (piece) => {
      if (!changed.has(piece)) for (const [id, make] of Object.entries(piece[1])) piece[1][id] = (module, ...rest) => {
        make(module, ...rest);
        if (!module.exports || !Object.hasOwn(module.exports, name)) return;
        const whole = module.exports;
        const drawn = (props) => {
          if (!sessionStorage.repaired) throw new Error(text);
          return whole[name](props);
        };
        module.exports = Object.create(whole, { [name]: { value: drawn } });
      };
      changed.add(piece);
      return now.call(all, piece);
    }; },
  });
}, [name, text]);

export const repair = (page) => page.evaluate(() => { sessionStorage.repaired = "1"; });
