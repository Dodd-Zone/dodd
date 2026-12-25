"use client";

// Task settings (/tasks/settings, frame 0063): the statuses, the priorities and the default project with one Save for the three, and under
// them the trash, where each Restore is done at once. What is typed stays through every reading, every failed or slow save and every Restore,
// and in this browser until it is saved or discarded.
// The projects themselves are on /projects and in the settings of each. Styles: app/styles/dodd-tasks.css.
// Pinned by scripts/task-settings-form.selftest.ts and e2e/specs/43-task-settings.spec.mjs.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { EmptyState, FormSection, InlineAlert, Select, Skeleton, TextLink } from "@dodd/ui";
import { DraftBar, SavedNow } from "@/components/page/DraftBar";
import { hasDraft, useDraft } from "@/components/page/use-draft";
import { useNewest } from "@/components/page/use-newest";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { useRefresh } from "@/components/page/use-refresh";
import { useRegularRead } from "@/components/page/use-regular-read";
import { toast } from "@/components/shell/ToastHost";
import type { PageView } from "@/lib/pages/page-view";
import { NO_SETTINGS, type TaskSettingsPage } from "@/lib/pages/task-settings-view";
import { counted, firstNames, projectFileFault } from "@/lib/pages/words";
import { ApiError, getTaskSettings, getTaskUsage, type LoadedSettings } from "@/lib/tasks-client";
import { useTyped } from "@/lib/typed-text";
import { CATEGORY, changesOf, draftOf, madeOf, movedWords, NAMES, problemsIn, refusalOf, rowsOver, same, saveOf, textOfRows, unlistedWords, unusable, untouched, whyLeft, type Draft, type ListName, type Made } from "./draft";
import { COLOURS, Entries } from "./Entries";
import { KEPT, saveSettings } from "./save-settings";
import { Strays } from "./Strays";
import { Trash } from "./Trash";

const LISTS = ["statuses", "priorities"] as const;
/** The name of what is typed here, in this browser. */
const KEEP = "task-settings";
/** Another tab may save, and a task may be deleted, while this page is open. */
const AGAIN_MS = 60_000;
type Wrong = Record<ListName, Record<string, string>>;
const RIGHT: Wrong = { statuses: {}, priorities: {} };
type Readable = PageView<TaskSettingsPage> & { settings: LoadedSettings };

export function TaskSettings({ view }: { view?: Loading<TaskSettingsPage> }) {
  const read = usePageView(view, NO_SETTINGS);
  const [refreshing, refresh] = useRefresh();
  // While it is read again the page stays, and with it what was typed. So it does over a reading that failed.
  const [last, setLast] = useState(read);
  if (read && read !== last) setLast(read);
  const [good, setGood] = useState<Readable | null>(null);
  if (last?.settings && last !== good && !unusable(last.settings)) setGood(last as Readable);
  useRegularRead(last?.asOf, refresh, AGAIN_MS);
  useAnchors(Boolean(last));

  if (!last) return <div className="dodd-task-settings"><Skeleton label="Loading the task settings" rows={8} /></div>;
  const broken = last.settings && unusable(last.settings);
  const projects = last.settings?.identityError;
  const retry = { onRetry: refresh, retrying: refreshing };
  const files = last.usage?.broken ?? 0;
  const trash = <section id="trash" className="dodd-focus" tabIndex={-1}><Trash trash={last.trash} asOf={last.asOf} /></section>;
  return (
    <div className="dodd-task-settings">
      {last.error ? <InlineAlert key="error" tone="error" text={good ? "The task settings can't be read now. This is from before." : "The task settings can't be read"} sources={[last.error]} {...retry} /> : null}
      {broken ? <InlineAlert key="broken" tone="error" text="Nothing can be saved until content/tasks/settings.yaml is repaired: it can't be used" sources={[{ name: "content/tasks/settings.yaml", reason: broken }]} {...retry} /> : null}
      {projects ? <InlineAlert key="projects" tone="warning" text="Nothing can be saved until each project file can be used" sources={[{ name: "content/projects", reason: projectFileFault(projects) }]} {...retry} /> : null}
      {last.partial.length ? <InlineAlert key="partial" tone="partial" text={`Some of this page can't be read: ${firstNames([...new Set(last.partial.map((p) => p.name))])}`} sources={last.partial} {...retry} /> : null}
      {files ? <InlineAlert key="files" tone="warning" text={`${counted(files, "task file")} can't be read, so ${files === 1 ? "it is" : "they are"} in none of these numbers`} action={<TextLink as={Link} href="/tasks" label="Tasks" />} /> : null}
      {good ? <SettingsForm page={good} usage={last.usage} locked={broken ? "This can't be saved until content/tasks/settings.yaml is repaired" : projects ? "This can't be saved until each project file can be used" : undefined}>{trash}</SettingsForm> : trash}
    </div>
  );
}

/** The anchors of the page before, and where what they named is now. */
const ANCHORS: Record<string, string> = { "#ts-statuses": "#statuses", "#ts-priorities": "#priorities", "#ts-default": "#default-project" };

/** `there`: the parts are drawn. */
function useAnchors(there: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!there) return;
    const go = () => {
      const { hash } = window.location;
      if (hash === "#ts-projects") return router.replace("/projects");
      const now = ANCHORS[hash];
      if (now) window.history.replaceState(window.history.state, "", now);
      const part = hash ? document.getElementById((now ?? hash).slice(1)) : null;
      part?.scrollIntoView();
      part?.focus({ preventScroll: true });
    };
    go(); // the browser looked for it before the page was there
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, [router, there]);
}

/** Without the task files nobody knows what uses a status, and 0 would let it go without a question. */
const countsOf = (usage: TaskSettingsPage["usage"]) => (usage && !usage.unread.some(({ source }) => source === "content/tasks") ? usage : null);

/** `children` stand between the form and its Save bar, which is the last thing on the page. `locked`: why nothing can be saved now. */
function SettingsForm({ page, usage: read, locked, children }: { page: Readable; usage: TaskSettingsPage["usage"]; locked?: string; children: ReactNode }) {
  const [{ settings }, setNow] = useNewest({ settings: page.settings, readAt: page.readAt });
  // Kept as long as the draft: what is typed while a new entry is saved, or left before the answer, still has it under the key it had before.
  const [madeText, setMadeText] = useTyped(`made:${KEEP}`, "");
  const made = useMemo(() => madeOf(madeText), [madeText]);
  const addMade = (more: Made) => { if (Object.keys(more).length) setMadeText((was) => JSON.stringify({ ...madeOf(was), ...more })); };
  const dropMade = (these: Made) => { if (Object.keys(these).length) setMadeText((was) => JSON.stringify(Object.fromEntries(Object.entries(madeOf(was)).filter(([key]) => !Object.hasOwn(these, key))))); };
  const [wrong, setWrong] = useState<Wrong>(RIGHT);
  // The numbers that a save read, until the page is read again.
  const [later, setLater] = useState<{ over: typeof read; usage: typeof read } | null>(null);
  const usage = later && later.over === read ? later.usage : read;
  const counts = countsOf(usage);

  const refuse = (at: Wrong, words: string): never => {
    setWrong(at);
    throw new Error(words);
  };
  async function put(over: LoadedSettings, changed: Partial<Draft>) {
    const sent = saveOf(over, { ...draftOf(over), ...changed }, made);
    let known = counts;
    // One that nobody used goes without a question, and the numbers can be a minute old.
    if (LISTS.some((list) => sent.rows[list].some((row) => row.gone))) {
      const now = await getTaskUsage();
      setLater({ over: read, usage: now });
      known = countsOf(now);
      if (!known) throw new Error("the tasks can't be read now, so nobody knows whether one uses what you removed");
    }
    const at = { statuses: problemsIn(sent.rows.statuses, "statuses", known?.statuses), priorities: problemsIn(sent.rows.priorities, "priorities", known?.priorities) };
    const lists = LISTS.filter((list) => Object.keys(at[list]).length);
    if (lists.length) refuse(at, `see the ${lists.map((list) => NAMES[list]).join(" and ")}`);
    // Before it goes out: the page can be gone when the answer comes, and the entry would be there a second time.
    addMade(sent.made);
    try {
      const answer = await saveSettings(sent.settings, over.mtime, sent.remap, over.identityRevision);
      if (!answer.settings) throw new TypeError("The answer broke off");
      return { sent, answer };
    } catch (e) {
      if (e instanceof TypeError) {
        // No answer: it may be saved.
        const read = await getTaskSettings().catch(() => null);
        if (read?.settings && !unusable(read.settings) && same(read.settings, sent.settings)) return { sent, answer: { ...read, movedBy: null, notMoved: [], unlisted: undefined } };
      }
      else if (e instanceof ApiError || (e instanceof Error && e.message === KEPT)) dropMade(sent.made); // refused: nothing of it is saved
      if (!(e instanceof ApiError) || !e.issues.length) throw e;
      const no = refusalOf(e.issues, sent);
      return refuse(no.at, no.words);
    }
  }
  async function save(changed: Partial<Draft>, from: Partial<Draft>) {
    let saved;
    try {
      saved = await put(settings, changed);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      const read = await getTaskSettings();
      // Somebody changed something else: that stays, and this is saved beside it. If it was the same list, the Save bar asks.
      if (unusable(read.settings) || !untouched(read.settings, from)) {
        if (!unusable(read.settings)) setNow(read);
        throw new Error("the settings were changed elsewhere");
      }
      saved = await put(read.settings, changed);
    }
    const { sent, answer } = saved;
    setWrong(RIGHT);
    setNow(answer);
    const left = answer.notMoved.filter((task) => task.moves.length);
    if (answer.unlisted) toast(unlistedWords(answer.unlisted), { tone: "error" });
    else if (left.length) toast(`Saved, but ${left.map((task) => task.id).slice(0, 5).join(", ")}${left.length > 5 ? ` and ${left.length - 5} more` : ""} could not be moved: ${whyLeft(left[0]!.reason, "Press Move in the list to try again.")}`, { tone: "error" });
    else if (answer.movedBy?.length) toast(`Saved, and ${movedWords(answer.movedBy, answer.settings)}`);
    else if (!answer.movedBy && Object.keys(sent.remap).length) toast("Saved. The answer was lost, so look at the numbers whether each task moved.");
    return draftOf(answer.settings);
  }

  const { values, set, dirty, moved, theirs, bar, discard } = useDraft(draftOf(settings), NAMES, save, { keep: KEEP });
  // What was typed here is what is stored, apart from the keys of new entries: an answer that nobody waited for. Nothing is unsaved then.
  useEffect(() => {
    const there = draftOf(settings);
    for (const name of LISTS) if (values[name] !== there[name] && textOfRows(rowsOver(settings, name, values[name], made)) === there[name]) set(name, there[name]);
  }, [settings, made, values.statuses, values.priorities]); // eslint-disable-line react-hooks/exhaustive-deps -- `set` is new with each drawing
  useEffect(() => { if (!dirty && !hasDraft(KEEP)) setMadeText(""); }, [dirty, setMadeText]);
  const change = (name: keyof Draft, value: string) => {
    if (name !== "defaultProject") setWrong((was) => ({ ...was, [name]: {} }));
    set(name, value);
  };
  const { words, moves } = changesOf(settings, values, counts, made);
  const list = (name: ListName) => {
    const rows = rowsOver(settings, name, values[name], made);
    return (
      <>
        <Entries list={name} rows={rows} made={made} saved={settings} counts={counts?.[name] ?? null} wrong={wrong[name]} onChange={(next) => change(name, textOfRows(next))} />
        <SavedNow
          show={theirs.includes(name)} label={`The ${NAMES[name]} as they are saved now`}
          text={(name === "statuses" ? settings.statuses.map((s) => [s.label, CATEGORY[s.category], s.board === false && "not on the board"])
            : settings.priorities.map((p) => [p.label, p.tone && COLOURS.find(({ value }) => value === p.tone)?.label])).map((words) => words.filter(Boolean).join(" · ")).join("\n")}
        />
        <Strays list={name} settings={settings} unknown={(name === "statuses" ? usage?.unknownStatuses : usage?.unknownPriorities) ?? []} onSaved={setNow} />
      </>
    );
  };
  // Then there is nothing to choose between: what is typed stays, and can only be taken back, all of it.
  const stuck = locked && dirty && bar.state !== "saving" ? { state: "blocked", message: locked, onDiscard: () => { setWrong(RIGHT); discard(); } } as const : {};
  // Kept over a change from before: what another part asks about now takes nothing off that.
  const kept = theirs.filter((name) => !moved.includes(name)).map((name) => NAMES[name]);
  const shown = bar.state === "conflict" ? `The ${moved.map((name) => NAMES[name]).join(" and the ")} changed elsewhere since you began${kept.length ? `. Saving also puts your ${kept.join(" and your ")} in the place of what was changed elsewhere` : ""}`
    : bar.warns ? `Saving puts yours in the place of what was changed elsewhere: ${words.join(", ")}`
      : `Unsaved: ${words.join(", ") || "the order"}`;
  return (
    <>
      <section id="statuses" className="dodd-focus" tabIndex={-1}><FormSection title="Statuses">{list("statuses")}</FormSection></section>
      <section id="priorities" className="dodd-focus" tabIndex={-1}><FormSection title="Priorities" note="The most urgent first">{list("priorities")}</FormSection></section>
      <section id="default-project" className="dodd-focus" tabIndex={-1}>
        <FormSection title="Default project" note="Used by Create task when no project filter is set">
          {settings.projects.length ? (
            <span data-part="project">
              <Select
                aria-label="Default project" value={values.defaultProject} onValueChange={(v) => change("defaultProject", v)}
                options={[{ value: "", label: "No project" }, ...settings.projects.map(({ key, name }) => ({ value: key, label: name, recordKey: key }))]}
              />
            </span>
          ) : <EmptyState text="There is no project yet" action={<TextLink as={Link} href="/projects" label="Projects" />} />}
          <SavedNow show={theirs.includes("defaultProject")} label="The default project as it is saved now" text={settings.projects.find(({ key }) => key === settings.defaultProject)?.name ?? "No project"} />
        </FormSection>
      </section>
      {children}
      <DraftBar bar={{ ...bar, change: shown, warns: bar.warns || (bar.state !== "conflict" && moves), saveLabel: "Save changes", onDiscard: () => { setWrong(RIGHT); bar.onDiscard?.(); }, ...stuck }} />
    </>
  );
}
