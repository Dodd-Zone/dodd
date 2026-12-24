---
type: Added
summary: "Dodd on a phone's home screen — its own icon, the name Dodd and a window without the browser's bar."
---

## What changed
The dashboard has a web app manifest (`/manifest.webmanifest`), PNG icons of 192 and 512 (one of them maskable) and an
Apple touch icon, all drawn from `app/icon.svg`. There is no service worker: nothing works offline and nothing
notifies. Which addresses may reach the dashboard is unchanged.

## Upgrade steps
- **Optional:** open the dashboard on a phone and choose "Add to the home screen".
