const credentialKey = /^(?:DODD|JARVIS)_MCP_BRIDGE_(?:TOKEN|HEADERS)$/i;

/** Move bridge credentials out of an environment so its children can't inherit them. */
export function takeMcpBridgeCredentials(env) {
  const credentials = {};
  for (const key of Object.keys(env)) {
    if (!credentialKey.test(key)) continue;
    const name = key.toUpperCase();
    // Strip stale credentials too, but only restore current ones to the bridge.
    if (name.startsWith("DODD_") && (key === name || credentials[name] === undefined)) credentials[name] = env[key];
    delete env[key];
  }
  return credentials;
}

/** Build a child environment without changing the caller's environment. */
export function withoutMcpBridgeCredentials(env) {
  const childEnv = { ...env };
  takeMcpBridgeCredentials(childEnv);
  return childEnv;
}
