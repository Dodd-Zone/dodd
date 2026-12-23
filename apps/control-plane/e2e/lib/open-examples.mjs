// The address of the examples page of @dodd/ui, and what stands on it. The whole page has over 20,000 elements: loading it costs a test
// about five times as much as a page with one component, and each press on it more too. So a spec names the components it checks.
import assert from "node:assert/strict";

export const ORIGIN = "https://examples.test";

/**
 * What the examples reported so far, read when the page is at rest. A control can tell its host a moment after the screen has changed (in an
 * effect, or in the browser's own `close` of a dialog), so a read right after something left the page came too early now and then.
 */
export const reports = (page) => page.evaluate(async () => { await globalThis.doddAtRest(); return globalThis.doddEvents; });

/**
 * Opens the page with only these `sections` (the names in `data-component`), or the whole page when none are given; `cases`: the small hosts instead.
 * Returns `ex(component, example)`, or `ex(host)`. A section or an example that isn't there fails at once, with its name.
 */
export async function openExamples(page, { sections, cases = false } = {}) {
  // An empty list or name would open a page without examples, where a selector finds nothing and a test passes on nothing.
  assert.ok(!sections || (sections.length && sections.every((name) => typeof name === "string" && name.trim())), `name the components this test loads, each as a text: ${JSON.stringify(sections)}`);
  await page.addInitScript(() => {
    // The browser's own two, taken before a test stops the clock of the page. After a frame, a new task comes behind all that wait already.
    const [frame, task] = [requestAnimationFrame.bind(globalThis), setTimeout.bind(globalThis)];
    const turn = () => new Promise((done) => frame(() => task(done)));
    globalThis.doddAtRest = async () => { await turn(); await turn(); };
  });
  await page.goto(`${ORIGIN}/${sections ? `?sections=${sections.join()}` : ""}${cases ? "#cases" : ""}`);
  const { missing, names } = await page.locator("main").evaluate((main) => ({
    missing: main.dataset.missing,
    names: [...main.querySelectorAll("[data-example], [data-case]")].map((e) => e.dataset.case ?? `${e.closest("[data-component]").dataset.component} ${e.dataset.example}`),
  }));
  assert.ok(!missing, `the examples page has no section ${missing}`);
  return (component, example) => {
    const name = example ? `${component} ${example}` : component;
    assert.ok(names.includes(name), `the examples page has no "${name}"${sections ? `; this test loads only ${sections.join(", ")}` : ""}`);
    return page.locator(example ? `[data-component="${component}"] [data-example="${example}"]` : `[data-case="${component}"]`);
  };
}
