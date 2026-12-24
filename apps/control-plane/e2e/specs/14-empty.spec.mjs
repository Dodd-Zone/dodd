// Case 14, empty: in a workspace with a config and nothing else every route shows an empty state, not
// an error, and capture works.
import assert from "node:assert/strict";
import { expectNotClipped } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

const ROUTES = [
  "/", "/tasks", "/tasks?view=board", "/tasks/settings", "/inbox", "/review", "/review?tab=history", "/missions", "/roadmaps", "/library", "/library/lessons", "/projects", "/inbound", "/sessions", "/system", "/system?tab=versions",
];

flow("empty", { server: "empty", parallel: true }, async ({ page, phone, go, write }) => {
  for (const route of ROUTES) {
    const res = await go(route);
    assert.ok(res.status() < 400, `${route} answers ${res.status()}`);
    await page.locator("h1").first().waitFor({ state: "visible", timeout: 10_000 }).catch(() => assert.fail(`${route} shows no heading`));
    const text = await page.locator("main").innerText();
    assert.ok(!/something went wrong|application error|undefined|\[object|NaN\b|Invalid Date/i.test(text), `${route} shows an error or a raw value: ${text.match(/something went wrong|application error|undefined|\[object[^\]]*\]|NaN\b|Invalid Date/i)?.[0]}`);
    await expectNotClipped(page, { scope: "main" });
  }

  // Capture works on an empty workspace.
  const title = `Empty workspace note from the ${phone ? "phone" : "desktop"}`;
  await go("/tasks");
  if (phone) {
    await page.locator(".dodd-phone-tabs").getByRole("button", { name: /capture/i }).click();
    const input = page.getByRole("dialog").locator("input, textarea").first();
    await input.fill(title);
    await write(() => input.press("Control+Enter"));
  } else {
    await page.getByRole("button", { name: "Capture", exact: true }).click();
    const input = page.getByRole("dialog").locator("input, textarea").first();
    await input.fill(title);
    await write(() => input.press("Control+Enter"));
  }
  await go("/inbox");
  await page.locator(".dodd-page .dodd-row", { hasText: title }).first().waitFor();
});
