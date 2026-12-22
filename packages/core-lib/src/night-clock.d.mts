export const NIGHTS: { zone: string; at: string; day: string; hour: number }[];
export function inZone<T>(zone: string, fn: () => T): T;
export function atMoment<T>(iso: string, fn: () => T): T;
export function clockImport(iso: string): string;
