// The self-tests' counter: check() counts and names what failed. The counts are live bindings, so a test
// ends with its own line and exit code: console.log(`${passed}/${total} passed`).
export let passed = 0;
export let failed = 0;
export let total = 0;
export { passed as pass };

export function check(name, ok, detail = "") {
  if (typeof ok?.then === "function") [ok, detail] = [false, "a promise: await it first"];
  total++;
  if (ok) return void passed++;
  failed++;
  const text = detail && typeof detail === "object" && !(detail instanceof Error) ? JSON.stringify(detail) : String(detail ?? "");
  console.log(`FAIL ${name}${text && `\n     ${text.slice(0, 1500)}`}`);
}
