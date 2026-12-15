export interface KitAssets {
  /** The kit script, to be inlined in a <script> element. */
  readonly js: string;
  /** The kit stylesheet, to be inlined in a <style> element. */
  readonly css: string;
  /** The script's CSP hash source without quotes (`sha256-<base64>`); quote it in `script-src`. */
  readonly jsHash: string;
}

export function kitAssets(): KitAssets;
