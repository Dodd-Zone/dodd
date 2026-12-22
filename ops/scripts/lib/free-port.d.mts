/** A port on 127.0.0.1 that is free now, and that this process has not picked before. */
export function freePort(): Promise<number>;
/** Several of them, all different. */
export function freePorts(count: number): Promise<number[]>;
