// The environment a self-test starts its processes with. A Dodd session sets DODD_* switches
// (DODD_HOME, DODD_LESSONS_TOOL=0, DODD_PRESENCE=0, ...); a self-test that inherits them tests
// the caller's settings instead of the defaults, and fails or passes for the wrong reason.
// Plain ESM without dependencies: the self-test runners and the plugin hooks' self-tests load it.

/** Variables that steer the self-tests themselves (docs/configuration.md), so they are kept. */
const KEPT = /^DODD_(SELFTEST_[A-Z_]+|SCRIPT_CONCURRENCY|TEST_TMP|NO_BROWSER|CLAUDE_BIN|PACK_ROUTES_DEV|A2_BASE_CORE)$/i;

/** `env` without the DODD_* and JARVIS_* variables of the session that started the test, plus `extra`. */
export function selftestEnv(env = process.env, extra = {}) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!/^(DODD|JARVIS)_/i.test(k) || KEPT.test(k)) out[k] = v;
  return { ...out, ...extra };
}
