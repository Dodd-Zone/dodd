// Keeps what the owner types on the page of a round: each answer goes to the dashboard a moment after it was typed, and until it is there it
// stays here and in this tab's own store, also over a reload. No React and no browser in it. Pinned by scripts/round-page.selftest.ts.

import { canTake, draftOf, type DraftInput, type RoundDrafts } from "@dodd/tasks/round-model";
import type { RoundState } from "@/lib/data/rounds";

/** Why something typed isn't saved. `away`: no answer came, so it is tried again. `changed`: another window has changed the answer. `closed`: it was read or withdrawn. */
export type Problem = "away" | "failed" | "changed" | "closed";
export interface Typed {
  input: DraftInput;
  /** The key of the draft it was typed over; null: there was none. */
  base: string | null;
  problem?: Problem;
  /** `failed`: the reason. */
  why?: string;
}
export interface Kept { state: RoundState; typed: Readonly<Record<string, Typed>> }
/** What the dashboard answered. `state`: the round as it is now, also after a refusal. null: no answer came. */
export type Answer = { ok: boolean; code?: string; error?: string; state?: RoundState; refused?: { question: string; why: string }[] } | null;
/** `path` "record" only reads the round. */
export type Send = (path: string, body: { id: string; [more: string]: unknown }, last?: boolean) => Promise<Answer>;
export interface Store { read: () => string | null; write: (text: string | null) => void }

/** Whether a press has done its work, seen in the round itself: what an answer that got lost would have said. `shown`: what the look showed. */
const DONE: Record<string, (now: RoundState, shown: RoundState, looked: readonly string[]) => boolean> = {
  take: ({ round, drafts }) => !round.questions.some((q) => canTake(q, draftOf(q, drafts))),
  undo: ({ drafts }) => !Object.values(drafts).some((d) => d.taken),
  dismiss: ({ round }) => Boolean(round.withdrawn),
  send: ({ round }, shown, looked) => looked.length > 0 && looked.every((id) => {
    const q = shown.round.questions.find((x) => x.id === id), key = q && draftOf(q, shown.drafts)?.key;
    return Boolean(key) && round.questions.find((x) => x.id === id)?.sent_key === key;
  }),
};

const inputOf = (d: DraftInput | null): DraftInput => ({ ...(d?.choices?.length ? { choices: d.choices } : {}), ...(d?.text ? { text: d.text } : {}), ...(d?.note ? { note: d.note } : {}), ...(d?.discuss ? { discuss: true } : {}) });
const same = (a: DraftInput | null, b: DraftInput | null) => {
  const [x, y] = [inputOf(a), inputOf(b)];
  return x.text === y.text && x.note === y.note && x.discuss === y.discuss && JSON.stringify([...(x.choices ?? [])].sort()) === JSON.stringify([...(y.choices ?? [])].sort());
};

export class Keeper {
  private kept: Kept;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly flights = new Map<string, Promise<void>>();
  /** Left for another page, and still behind a save on its way. */
  private readonly queued = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(first: RoundState, private readonly send: Send, private readonly store: Store) {
    this.kept = { state: first, typed: {} };
  }

  readonly now = () => this.kept;
  readonly listen = (on: () => void) => {
    this.listeners.add(on);
    return () => { this.listeners.delete(on); };
  };
  private set(next: Partial<Kept>) {
    this.kept = { ...this.kept, ...next };
    if (next.typed) this.store.write(Object.keys(next.typed).length ? JSON.stringify(next.typed) : null);
    for (const on of this.listeners) on();
  }
  private put(question: string, typed: Typed | null) {
    const { [question]: _was, ...others } = this.kept.typed;
    this.set({ typed: typed ? { ...others, [question]: typed } : others });
  }
  private stored(question: string) {
    const q = this.kept.state.round.questions.find((x) => x.id === question);
    return q ? draftOf(q, this.kept.state.drafts) : null;
  }

  /** What was typed before a reload and had not reached the dashboard. */
  restore() {
    let left: unknown;
    try {
      left = JSON.parse(this.store.read() ?? "null");
    } catch { /* nothing that can be used */ }
    if (!left || typeof left !== "object") return;
    const known = this.kept.state.round.questions.map((q) => q.id);
    const typed = Object.fromEntries(Object.entries(left as Record<string, Typed>).filter(([id, t]) => known.includes(id) && t && typeof t.input === "object" && (t.base === null || typeof t.base === "string")).map(([id, t]) => [id, { input: t.input, base: t.base }]));
    this.set({ typed: { ...typed, ...this.kept.typed } });
    for (const id of Object.keys(typed)) void this.save(id);
  }

  /** The round as somebody has read it: an older reading changes nothing. What is typed stays, and what could not be saved is tried again. */
  take(state: RoundState) {
    if (state.stamp < this.kept.state.stamp || state === this.kept.state) return;
    this.set({ state });
    for (const [id, t] of Object.entries(this.kept.typed)) if (t.problem === "away" || t.problem === "failed") void this.save(id);
  }

  /** What stands in the fields: what is typed, else what is stored. */
  drafts(): RoundDrafts {
    const { state, typed } = this.kept, out: RoundDrafts = { ...state.drafts };
    for (const [id, t] of Object.entries(typed)) {
      const input = inputOf(t.input), was = this.stored(id);
      // A note does not make a recommendation that was taken another answer.
      if (Object.keys(input).length) out[id] = { key: "typed", ...input, ...(was?.taken && !input.discuss && same({ ...was, note: "" }, { ...input, note: "" }) ? { taken: true } : {}) };
      else delete out[id];
    }
    return out;
  }

  edit(question: string, input: DraftInput, wait = 0) {
    const was = this.kept.typed[question];
    this.put(question, { input, base: was ? was.base : this.stored(question)?.key ?? null, ...(was?.problem === "changed" ? { problem: "changed" as const } : {}) });
    clearTimeout(this.timers.get(question));
    this.timers.delete(question);
    if (was?.problem === "changed") return; // the owner chooses first which of the two stays
    if (wait) this.timers.set(question, setTimeout(() => void this.save(question), wait));
    else void this.save(question);
  }

  /** One at a time for a question, so that they arrive in the order they were typed. */
  save(question: string, last = false, inTurn = !last): Promise<void> {
    clearTimeout(this.timers.get(question));
    this.timers.delete(question);
    const before = this.flights.get(question);
    const flight = (before && inTurn ? before : Promise.resolve()).then(() => this.sendOne(question, last)).finally(() => { if (this.flights.get(question) === flight) this.flights.delete(question); });
    this.flights.set(question, flight);
    return flight;
  }
  private async sendOne(question: string, last: boolean) {
    this.queued.delete(question);
    const mine = this.kept.typed[question];
    if (!mine || mine.problem === "changed" || mine.problem === "closed") return;
    const answer = await this.send("draft", { id: this.kept.state.round.id, question, expected: mine.base, input: mine.input }, last);
    const now = this.kept.typed[question];
    if (!now) return;
    if (answer?.state) this.takeQuietly(answer.state);
    const stored = this.stored(question);
    if (answer?.ok) {
      if (now.input === mine.input) return this.put(question, null);
      // Typed on meanwhile: its own save follows, unless another window was quicker.
      return this.put(question, { input: now.input, base: stored?.key ?? null, ...(same(stored, mine.input) ? {} : { problem: "changed" as const }) });
    }
    if (!answer) return this.put(question, { ...now, problem: "away" });
    const why = answer.refused?.find((r) => r.question === question)?.why;
    // The answer to an earlier try was lost, or both windows have the same: then there is nothing to choose.
    if (why === "changed") return this.put(question, same(stored, now.input) ? null : { ...now, problem: "changed" });
    // A wish to discuss came after the round was withdrawn: the sent answer can still be changed, so the question says why this isn't saved.
    const late = why === "withdrawn" && !this.kept.state.round.questions.find((q) => q.id === question)?.withdrawn;
    this.put(question, !late && (why === "read" || why === "withdrawn") ? { ...now, problem: "closed" } : { ...now, problem: "failed", why: answer.error });
  }
  private takeQuietly(state: RoundState) {
    if (state.stamp >= this.kept.state.stamp) this.set({ state });
  }

  /** "Keep mine" and "Take the other": which of two answers stays. */
  keepMine(question: string) {
    const t = this.kept.typed[question];
    if (!t) return;
    this.put(question, { input: t.input, base: this.stored(question)?.key ?? null });
    void this.save(question);
  }
  takeOther(question: string) {
    this.put(question, null);
  }

  /** Everything typed is on its way. True once all of it is saved. */
  async settle(): Promise<boolean> {
    for (let i = 0; i < 5; i++) {
      const open = Object.entries(this.kept.typed).filter(([, t]) => t.problem !== "changed" && t.problem !== "closed");
      if (!open.length) break;
      await Promise.all(open.map(([id]) => this.save(id)));
      if (Object.values(this.kept.typed).some((t) => t.problem)) break;
    }
    return !Object.values(this.kept.typed).some((t) => t.problem !== "closed");
  }
  /** The page goes: what still waits for its moment is sent now, and goes on without the page. `stays`: the window stays, so it can wait for
   *  an answer on its way; sent beside that one it would be refused as another window's change. When the window goes too, nothing waits any more. */
  leave(stays = false) {
    const waiting = new Set([...this.timers.keys(), ...(stays ? [] : this.queued)]);
    for (const id of waiting) {
      if (stays && this.flights.has(id)) this.queued.add(id);
      void this.save(id, true, stays);
    }
  }

  /** One of the owner's presses, after what is typed is saved. When the answer got lost, the round is read again and says whether it was done;
   *  a second press for something that was done already is no refusal either. `shown`: what the look showed, for "send". */
  async act(path: string, more: { looked?: Record<string, string>; confirmed?: true } = {}, shown = this.kept.state): Promise<Answer> {
    const id = this.kept.state.round.id, answer = await this.send(path, { id, ...more });
    const state = answer?.state ?? (await this.send("record", { id }))?.state;
    if (state) this.takeQuietly(state);
    if (answer?.ok || !state) return answer;
    if (DONE[path]?.(state, shown, Object.keys(more.looked ?? {}))) return { ok: true, state };
    return { error: "The dashboard's answer got lost. The round was read again, and this isn't done yet: try it again.", ...answer, ok: false, state };
  }
}
