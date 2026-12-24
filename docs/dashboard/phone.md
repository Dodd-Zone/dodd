# On a phone's home screen

A phone's "Add to the home screen" gives Dodd's mark, the name Dodd and a window without the browser's bar.

- `/manifest.webmanifest` (from `lib/phone-manifest.ts`) and `app/apple-icon.png` describe it. The icons are drawn from
  `app/icon.svg` by `node scripts/make-phone-icons.mjs`; run it again when the mark changes.
- There is no service worker: nothing works offline and nothing notifies.
- These files answer under the same Host rule as every page ("Who may call it" in `docs/dashboard.md`), so the phone
  has to reach the dashboard through a name or gateway that rule accepts.
- Behind a sign-in (the remote access), they answer only to a signed-in browser. Every page links the manifest with
  `crossorigin="use-credentials"`, so the browser sends the sign-in with that request. Whether a phone sends it with its
  icon requests too has not been checked: without it the home screen may show a letter instead of the mark.
- Some browsers, Chrome on Android among them, open a window of its own only for an HTTPS address.
