export let passed: number;
export let failed: number;
export let total: number;
export { passed as pass };
export function check(name: string, ok: boolean, detail?: unknown): void;
