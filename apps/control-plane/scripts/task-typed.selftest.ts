// What is kept in a browser: forms by name (lib/typed-text.ts), and the notes that the task editor before the panel left there
// (components/tasks/task/old-draft.ts). The hook is read through a server render: effects and re-renders do not run.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { takeOldDraft } from "@/components/tasks/task/old-draft";
import { useTyped } from "@/lib/typed-text";

const kept = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
} as Storage;

function mount<T>(useHook: () => T): T {
  let result!: T;
  renderToStaticMarkup(createElement(function Harness() {
    result = useHook();
    return null;
  }));
  return result;
}

test("a kept form with other fields, or none: what doesn't fit is as if nothing was typed", () => {
  const nothing = { text: "", title: null as string | null };
  const form = (stored: string) => {
    kept.set("dodd.typed:form", stored);
    let now = nothing;
    mount(() => useTyped("form", nothing))[1]((is) => (now = is));
    return now;
  };
  assert.deepEqual(form('{"text":"Mine","title":"Yours"}'), { text: "Mine", title: "Yours" });
  assert.deepEqual(form('{"text":"Mine","title":null}'), { text: "Mine", title: null });
  assert.deepEqual(form('{"text":7,"title":["x"],"old":"field"}'), nothing);
  assert.deepEqual(form('{"title":"Yours"}'), { text: "", title: "Yours" });
  for (const stored of ["null", '"text"', "7", "[]", "{", ""]) assert.deepEqual(form(stored), nothing, stored);
});

test("notes that the editor before has kept are taken over once", () => {
  const key = "dodd.task-draft.T-0001";
  assert.equal(takeOldDraft("T-0001"), null);
  kept.set(key, '{"v":1,"text":"typed","base":"saved"}');
  assert.deepEqual(takeOldDraft("T-0001"), { text: "typed", base: "saved" });
  assert.equal(kept.has(key), false);
  assert.equal(takeOldDraft("T-0001"), null);
  // The first form of it: the text alone, also where that looks like something else.
  for (const raw of ["plain text", '{"a":1}', "null"]) {
    kept.set(key, raw);
    assert.deepEqual(takeOldDraft("T-0001"), { text: raw, base: null });
  }
  const denied = () => { throw new Error("denied"); };
  globalThis.localStorage = { getItem: denied, setItem: denied, removeItem: denied } as unknown as Storage;
  assert.equal(takeOldDraft("T-0001"), null);
});
