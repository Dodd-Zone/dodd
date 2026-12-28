// Made-up keys, one for each rule of SCAN_RULES and more where a service has several forms, and ordinary texts that look
// like keys. The self-tests of token-shapes, lessons, the leak rules and the git guard use them. The keys are joined from
// parts, so that no scanner reads this file as holding one.

const join = (...parts) => parts.join("");
const run = (n) => "aB3dE6gH9k_Lm-4T".repeat(Math.ceil(n / 16)).slice(0, n);
const plain = (n) => "aB3dE6gH9kLm4TqW".repeat(Math.ceil(n / 16)).slice(0, n);
const hex = (n) => "9f8e7d6c5b4a3928".repeat(Math.ceil(n / 16)).slice(0, n);

/** [rule, what it is, key]. */
export const KEY_SAMPLES = [
  ["token-jwt", "a JWT", join("ey", "J", plain(17), ".", plain(20), ".", plain(20))],
  ["token-github", "a GitHub token", join("gh", "p_", plain(36))],
  ["token-slack", "a Slack token", join("xo", "xb-", "123456789012-", plain(24))],
  ["token-aws", "an AWS key", join("AK", "IA", "Z9Y8X7W6V5U4T3S2")],
  ["token-openai-anthropic", "an Anthropic key", join("s", "k-ant-", "api03-", run(93), "AA")],
  ["token-openai-anthropic", "an OpenAI key", join("s", "k-", plain(48))],
  ["token-openai-anthropic", "an OpenAI project key", join("s", "k-proj-", run(120))],
  ["token-openai-anthropic", "a key of small letters and digits", join("s", "k-", hex(32))],
  ["token-openai-anthropic", "a key that holds a UUID", join("s", "k-lf-", "9f8e7d6c-5b4a-4392-8f1e-0d9c8b7a6f5e")],
  ["private-key", "a private key", join("-----BEGIN ", "RSA PRIVATE KEY-----")],
  ["token-gitlab", "a GitLab token", join("gl", "pat-", run(20))],
  ["token-npm", "an npm token", join("np", "m_", plain(36))],
  ["token-stripe", "a Stripe key", join("s", "k_live_", plain(24))],
  ["token-stripe", "a Stripe key without a digit", join("r", "k_live_", "aBcDeFgHkLmNpQrStUvWxYza")],
  ["token-stripe", "a Stripe webhook secret", join("wh", "sec_", plain(32))],
  ["token-stripe", "a webhook secret in base64", join("wh", "sec_", "aB3d+", plain(9), "/", plain(16), "=")],
  ["token-google", "a Google key", join("AI", "za", run(35))],
  ["token-telegram", "a Telegram bot token", join("1234567890", ":AA", run(33))],
  ["token-telegram", "a Telegram bot token of the length in Telegram's examples", join("123456789", ":AA", run(32))],
];

/** Texts that hold no key. */
export const NO_KEYS = [
  "class=\"sk-loading-spinner-for-the-whole-page sk-fading-circle-2-of-the-container\"", // names of styles
  "task-list-with-more-than-24-letters risk-assessment-for-2026-and-beyond desk-A1B2C3D4E5F6G7H8I9J0K1L2",
  "the variant sk-<your key>, sk-..., sk-ant-xxxxxxxxxxxxxxxxxxxxxxxxxxxx and glpat-xxxxxxxxxxxxxxxxxxxx",
  "see sk-SK, the locale, and `glpat-` or `AIza` at the start of a key",
  "constraint pk_test_customers primary key; index pk_live_sessions_2; whsec_placeholder",
  "npm_config_registry npm_package_dependencies_typescript_version npm_lifecycle_event",
  `1735250400:${hex(40)} 12345678:${hex(32)} 20261227:${hex(64)}`, // a time and a hash
  `sha512-${plain(86)}== sha256:${hex(64)} ${hex(40)}`,
  `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA${plain(400)}/${plain(200)}+AI`,
  "https://example.com/a/sk-2026-12-27-notes-of-the-release?x=1#sk-more-about-the-new-release-notes",
  "1.2.3-beta.4+build.20261227 v0.66.2 12:34:56 2026-12-27T01:29:38Z",
];
