// Type contract of the Dodd band (hooks/band.tsx): the one value it keeps in $.state,
// declared under the plugin's name. `claude plugin validate` holds the module to it.
export type Tracked = 'unknown' | 'yes' | 'no'

declare module 'claude-code' {
  interface PluginState {
    dodd: { tracked: Tracked }
  }
}
