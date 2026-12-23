import { failed, type AsyncState } from "@/components/primitives/async";

/** One read of a page made of several: a failure is that part's error state, and the others stand. */
export async function settle<T>(source: string, work: () => Promise<T>): Promise<{ ok: T } | { error: AsyncState<never> }> {
  try {
    return { ok: await work() };
  } catch (e) {
    return { error: failed(source, e instanceof Error ? e.message : String(e)) };
  }
}
