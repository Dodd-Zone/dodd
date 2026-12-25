# On a phone's home screen

"Add to the home screen" gives Dodd's icon and a window without the browser's bar. Some browsers do that only for an HTTPS address.

- There is no service worker: nothing works offline, and nothing notifies.
- The phone must reach the dashboard under a name that it accepts ([dashboard.md](../dashboard.md), "Who may call it"). Behind a sign-in, the home screen may show a letter in place of the icon.
- `lib/phone-manifest.ts` makes `/manifest.webmanifest`. After a change of `app/icon.svg` run `node scripts/make-phone-icons.mjs`.
