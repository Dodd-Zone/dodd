// What a phone reads for "Add to the home screen". app/manifest.webmanifest/route.ts serves it and
// app/layout.tsx links it on every page; the layout takes the theme colour and the phone's title from
// here too. The PNG files are drawn from app/icon.svg by scripts/make-phone-icons.mjs;
// app/apple-icon.png is the one for iOS.
//
// Not app/manifest.ts, Next's own file for this: the link Next writes for that one has no
// crossorigin="use-credentials", and without it a browser asks for the manifest without cookies, so a
// dashboard behind a sign-in would refuse it.
import type { MetadataRoute } from "next";
import { cssVariables } from "@dodd/ui/tokens";

export function phoneManifest() {
  // The canvas, which the page and the top bar stand on.
  const canvas = cssVariables["--dodd-color-canvas"];
  return {
    name: "Dodd",
    short_name: "Dodd",
    start_url: "/",
    display: "standalone",
    background_color: canvas,
    theme_color: canvas,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  } satisfies MetadataRoute.Manifest;
}
