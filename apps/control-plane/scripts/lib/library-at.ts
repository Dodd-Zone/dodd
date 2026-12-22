// The Library list as it is drawn at an address, without a browser: for library-list.selftest.ts and e2e/specs/11-library.spec.mjs.
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LibraryPage } from "../../lib/pages/library";
import type { PageView } from "../../lib/pages/page-view";

(globalThis as { React?: unknown }).React = React;
const h = React.createElement;

export function libraryAt({ query = "", now, zone = "UTC", loading = false, rows, ...more }: { query?: string; now: string; zone?: string; loading?: boolean } & Partial<PageView<LibraryPage>> & Pick<LibraryPage, "rows">): string {
  /* eslint-disable @typescript-eslint/no-require-imports -- after React is there for the components that name it */
  const { LibraryList } = require("../../components/library/LibraryList") as typeof import("../../components/library/LibraryList");
  const { ShellUIProvider } = require("../../components/shell/shell-context") as typeof import("../../components/shell/shell-context");
  const { WorkspaceClock } = require("../../components/shell/WorkspaceClock") as typeof import("../../components/shell/WorkspaceClock");
  const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext, SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const view = { rows, headers: [], partial: [], counts: {}, asOf: new Date(now).toISOString(), ...more } as PageView<LibraryPage>;
  const list = h(WorkspaceClock, { timeZone: zone, offsetMinutes: 0, children: h(ShellUIProvider, null, h(LibraryList, { view: loading ? undefined : view })) });
  return renderToStaticMarkup(h(AppRouterContext.Provider, { value: router }, h(PathnameContext.Provider, { value: "/library" }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) }, list))));
}
