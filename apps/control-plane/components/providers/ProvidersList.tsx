"use client";

// Providers (System): which agent tools Dodd reads, from which homes, and what they got lately. A home opens beside the list, where a
// further one is named or removed; "Add home" puts a new one into the list. Only this computer's private settings change, never a home.
// Pinned by scripts/providers-homes.selftest.ts and e2e/specs/35-providers-list.spec.mjs.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Button, CopyButton, Dialog, EmptyState, Field, Icon, InlineAlert, InlineConfirm, PanelSection, Row, RowList, SectionHeader, Select, Tag, TextField, TextLink, Time, timeWords, type RowLayout, type StatusName } from "@dodd/ui";
import { notKnown, whyNot } from "@/components/page/away";
import { DraftBar, RecordFooter } from "@/components/page/DraftBar";
import { GroupedLoading } from "@/components/page/GroupedLoading";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import { RecordContext, useChange } from "@/components/page/record-context";
import { useRecordPanel, type RecordKind } from "@/components/page/RecordPanel";
import { useDraft } from "@/components/page/use-draft";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import { refreshWhenBack, useRefresh } from "@/components/page/use-refresh";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { leave, useKeptText } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { PageHeading } from "@/components/ui/PageFrame";
import type { ListedHome, ProvidersPage, RecentRead } from "@/lib/pages/providers";
import type { RecordView } from "@/lib/pages/record-view";
import { counted } from "@/lib/pages/words";
import { SESSION_AGENTS, type SessionAgentId } from "@/lib/session-agents";

const BLANK: ProvidersPage = { rows: [], recent: [], skipped: {}, settingsUnread: false, writable: false, scoped: false, revision: null };
const NOUN = ["home", "homes"] as const;
/** The widths hold what usually stands in them, so the columns are in line over all groups. */
const LAYOUT: RowLayout = { lead: 120, cells: [72, { width: 120, end: true }, { width: 104, end: true }], status: 160, statusFirst: true };
const STATE: Record<ListedHome["state"], { kind: StatusName; label: string }> = {
  readable: { kind: "healthy", label: "Readable" },
  missing: { kind: "attention", label: "Folder missing" },
  noSessionFolder: { kind: "attention", label: "Not a session folder" },
  unreadable: { kind: "attention", label: "Can't be read" },
  unused: { kind: "off", label: "Not used here" },
  reading: { kind: "running", label: "Checking" },
};
/** What to do about it. */
const TODO: Partial<Record<ListedHome["state"], string>> = {
  missing: "Nothing is there. Use the tool here once, or remove it, then add it again",
  noSessionFolder: "It has no folder for sessions. Use the tool here once, or remove it, then add it again",
  unreadable: "Dodd can't open it. Check the folder, then load the page again",
};
const RECENT: RowLayout = { lead: 16, cells: [{ width: 112, end: true }] };
const ABOUT = "Saved on this computer only. A home without the tool's session folder is listed, and nothing is read from it.";
const ABOUT_SCOPED = "This dashboard reads only its workspace's own homes, so they can't be changed here.";
const about = (words: string) => <p key="about" className="homes-about">{words}</p>;
const SESSION_FOLDER: Record<SessionAgentId, string> = { claude: "projects/", codex: "sessions/", antigravity: "antigravity/brain/" };
const READ_BY: Record<SessionAgentId, string> = { claude: "the Sessions page, the search and Untracked", codex: "the Sessions page and the search", antigravity: "this page only" };
/** The tools a home can be added for: the ones whose further homes are read. */
const ADDABLE = SESSION_AGENTS.filter((a) => a.id !== "antigravity");
const labelOf = (agent: SessionAgentId) => SESSION_AGENTS.find((a) => a.id === agent)!.label;

/** One change of the list. Its words name no folder. */
async function sendChange(change: Record<string, unknown>): Promise<{ id: string }> {
  const answer = await fetch("/api/providers/homes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(change) });
  const said = (await answer.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!answer.ok || !said.id) throw new Error(said.error ?? "The change did not go through.");
  return { id: said.id };
}

/** Beside the title: when the homes were looked at. */
function HomesChecked({ at }: { at?: string }) {
  const { now } = usePageRefresh(at);
  const words = at && timeWords({ value: at, now, timeZone: "UTC", format: "ago" });
  return words ? `Homes checked ${words.text}` : " ";
}

// ---- The home beside the list ----

/** The name, and the Save bar for it. */
function HomeName({ home, forget }: { home: ListedHome; forget: RefObject<() => void> }) {
  const router = useRouter();
  const draft = useDraft({ name: home.name }, { name: "name" }, async ({ name }) => {
    await sendChange({ action: "rename", tool: home.agent, id: home.id, name, revision: home.revision });
    // Until the list is read again, the field would show the old name beside "Saved".
    await refreshWhenBack(router);
    return { name: name?.trim() };
  });
  forget.current = draft.discard;
  return (
    <>
      <Field label="Name"><TextField value={draft.values.name} maxLength={40} readOnly={!home.editable} onChange={(e) => draft.set("name", e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") draft.save(); }} /></Field>
      {home.editable ? <DraftBar bar={draft.bar} /> : null}
    </>
  );
}

function RemoveHome({ home, forget }: { home: ListedHome; forget: RefObject<() => void> }) {
  const record = useContext(RecordContext);
  const { change, busy, error } = useChange();
  const remove = async () => {
    if (await change(() => sendChange({ action: "remove", tool: home.agent, id: home.id, revision: home.revision }))) {
      toast(`Removed the home “${home.name}”. Its files are where they were.`);
      flushSync(() => forget.current());
      record?.leave();
    }
  };
  return (
    <div className="homes-remove">
      {error ? <InlineAlert tone="error" text={`The home was not removed: ${error}`} /> : null}
      <InlineConfirm
        question={`Remove “${home.name}”? Its sessions leave the lists.`} confirmLabel="Remove home" tone="destructive" layout="stacked" busy={busy} busyLabel="Removing…"
        trigger={<Button variant="destructive" icon="trash">Remove home</Button>} onConfirm={() => void remove()}
      />
      <p className="dodd-none">Dodd stops reading this folder; the files stay where they are.</p>
    </div>
  );
}

function HomePanel({ home, ...at }: { home: RecordView<ListedHome>; level: 2 | 3 }) {
  const clock = { now: Date.parse(home.asOf), timeZone: useWorkspaceZone() ?? "UTC" };
  // A short folder that begins at the home folder is a path a shell takes; a cut one is not.
  const whole = home.folder === "~" || home.folder.startsWith("~/");
  const forget = useRef(() => {});
  const facts: [string, ReactNode][] = [
    ["Sessions found", home.sessions === null ? "Not known" : home.sessions.toLocaleString("en-US")],
    ["Last session", home.sessions === 0 ? "never" : home.last === null ? "Not known" : <Time key="last" value={home.last} {...clock} format="ago" />],
    ["Oldest session", home.sessions === 0 ? "never" : home.first === null ? "Not known" : <Time key="first" value={home.first} {...clock} format="date" />],
    ["Read by", home.state === "readable" ? READ_BY[home.agent] : home.state === "reading" ? "Not known" : "Nothing to read now"],
  ];
  return (
    <>
      <PanelSection title="Home" {...at}>
        <HomeName key={home.id} home={home} forget={forget} />
        <Field label="Tool"><TextField value={labelOf(home.agent)} readOnly /></Field>
        <Field label="Folder" help={`The folder that holds ${SESSION_FOLDER[home.agent]}`}><TextField mono value={home.folder} readOnly /></Field>
        {whole ? <CopyButton value={home.folder} label="Copy path" words="Copy path" /> : null}
        {TODO[home.state] ? <p className="dodd-none">{TODO[home.state]}</p> : null}
      </PanelSection>
      <PanelSection title="Properties" {...at}>
        <dl className="dodd-linked">{facts.map(([what, value]) => <div key={what}><dt>{what}</dt><dd>{value}</dd></div>)}</dl>
      </PanelSection>
      <PanelSection title="In the list" {...at}>
        <p className="dodd-none">If a session is in two homes, Dodd shows it once, from the file that was written last.</p>
        {home.primary ? <p className="dodd-none">The default home is where the tool itself keeps its sessions. It can&apos;t be renamed or removed here.</p> : null}
      </PanelSection>
      {home.editable ? <RecordFooter><RemoveHome key={home.id} home={home} forget={forget} /></RecordFooter> : null}
    </>
  );
}

const HOME: RecordKind<ListedHome, ListedHome> = {
  noun: "home",
  param: "home",
  idIsNoName: true,
  words: { missing: "That home isn't in this list. It may have been removed." },
  all: { href: "/system?tab=providers", label: "All homes" },
  of: (home) => home.id,
  header: (home) => ({ title: home.name, status: STATE[home.state] }),
  sections: (home, at) => <HomePanel home={home} {...at} />,
};

// ---- Adding one ----

interface NewHome {
  name: string;
  tool: string;
  folder: string;
}
const NEW_HOME: NewHome = { name: "", tool: ADDABLE[0]!.id, folder: "" };

/** Open as long as it is rendered. `typed` stays with the list, so that Escape loses nothing. `onAdded` hears of the home only while the
 *  dialog is still open; after that a toast says so and leads to it. */
function AddHome({ revision, typed: { name, tool, folder }, onType, onAdded, onClose }: { revision: string | null; typed: NewHome; onType: (next: NewHome) => void; onAdded: (id: string) => void; onClose: () => void }) {
  const form = useId();
  const first = useRef<HTMLInputElement>(null);
  const set = (field: keyof NewHome) => (to: string) => onType({ name, tool, folder, [field]: to });
  const [discarding, setDiscarding] = useState(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  useKeptText(Boolean(name || folder));
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!name.trim() || !folder.trim()) return setFailed("Give the home a name and its folder.");
    setBusy(true);
    setFailed(null);
    const from = window.location.pathname;
    const stays = () => open.current && window.location.pathname === from;
    try {
      const { id } = await sendChange({ action: "add", tool, name, folder, revision });
      onType(NEW_HOME);
      await refreshWhenBack(router);
      const label = `Added the home “${name.trim()}”`;
      if (stays()) {
        toast(label);
        onAdded(id);
      } else {
        const href = `/system?tab=providers&home=${id}`;
        toast(label, { action: { label: "Open", onSelect: () => leave(() => router.push(href), new URL(href, window.location.href)) } });
      }
    } catch (err) {
      const why = err instanceof TypeError ? notKnown("It isn't known whether the home was added.") : whyNot(err);
      if (!stays()) return toast(`The home “${name.trim()}” was not added: ${why}`, { tone: "error" });
      setFailed(why);
      // The list may have changed: the next try goes with what is there now.
      void refreshWhenBack(router);
      setBusy(false);
    }
  };
  return (
    <Dialog
      className="dodd-add-home" title="Add home" start={first} onClose={onClose}
      footer={(
        <>
          {failed ? <InlineAlert tone="error" text={failed} /> : null}
          <div data-part="buttons">
            {(name || folder) && !busy ? (
              <InlineConfirm
                question="Discard what you typed?" confirmLabel="Discard" cancelLabel="Keep editing" tone="destructive" open={discarding} onOpenChange={setDiscarding}
                trigger={<Button variant="quiet">Cancel</Button>} onConfirm={() => { onType(NEW_HOME); onClose(); }}
              />
            ) : <Button variant="quiet" onClick={onClose}>Cancel</Button>}
            {discarding ? null : <Button variant="primary" type="submit" form={form} busy={busy} busyLabel="Adding…">Add home</Button>}
          </div>
        </>
      )}
    >
      <form id={form} noValidate onSubmit={(e) => void add(e)}>
        <Field label="Name" required><TextField ref={first} value={name} maxLength={40} readOnly={busy} onChange={(e) => set("name")(e.target.value)} /></Field>
        <Field label="Tool"><Select value={tool} options={ADDABLE.map((a) => ({ value: a.id, label: a.label }))} onValueChange={set("tool")} disabled={busy} /></Field>
        <Field label="Folder" required help={`The whole path of the folder that holds ${SESSION_FOLDER[tool as SessionAgentId]}. It is only looked at; nothing in it changes.`}>
          <TextField mono value={folder} readOnly={busy} spellCheck={false} autoCapitalize="off" onChange={(e) => set("folder")(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

const SKIPPED: Record<keyof ProvidersPage["skipped"], (n: number) => string> = {
  notAbsolute: (n) => (n === 1 ? "1 is not an absolute path" : `${n} are not absolute paths`),
  repeated: (n) => (n === 1 ? "1 repeats an earlier home" : `${n} repeat an earlier home`),
  overLimit: (n) => `${n} ${n === 1 ? "is" : "are"} past the limit of 10 further homes`,
  noList: (n) => (n === 1 ? "1 is not a list of folders" : `${n} are not lists of folders`),
};

/** What is wrong in the owner's private file. */
function SettingsAlerts({ skipped, settingsUnread, focusAfter }: Pick<ProvidersPage, "skipped" | "settingsUnread"> & { focusAfter: RefObject<HTMLElement | null> }) {
  const [retrying, refresh] = useRefresh();
  const why = (Object.keys(SKIPPED) as (keyof typeof SKIPPED)[]).flatMap((reason) => (skipped[reason] ? [SKIPPED[reason](skipped[reason])] : []));
  const total = Object.values(skipped).reduce((sum, n) => sum + n, 0);
  const alert = { tone: "warning", retrying, onRetry: refresh, focusAfter } as const;
  return (
    <>
      {settingsUnread ? <InlineAlert key="unread" {...alert} text="The settings of this computer can't be read. Further homes are missing from this list, and their sessions from Sessions. Correct the file, then retry." sources={[{ name: ".dodd/machine.yaml", reason: "The further homes stand in it under agentHomes" }]} /> : null}
      {total ? <InlineAlert key="skipped" {...alert} text={`${counted(total, "entry", "entries")} for further homes ${total === 1 ? "was" : "were"} skipped and ${total === 1 ? "is" : "are"} not in this list: ${why.join(", ")}. Correct the list, then retry.`} sources={[{ name: ".dodd/machine.yaml", reason: "The list is agentHomes in this file" }]} /> : null}
    </>
  );
}

/** Nothing where it is not known: the state says why. */
const sessionsFound = (n: number | null, kind = "") => (n === null ? null : `${n.toLocaleString("en-US")} ${kind}${n === 1 ? "session" : "sessions"}`);

const said = ({ kind, count }: RecentRead) =>
  kind === "unreadable" ? "Can't be read" : kind === "undated" ? `${sessionsFound(count)} with no known start` : sessionsFound(count, "new ");

/** The heading stands by itself while the homes are not there, so that the way to Sessions always is. */
const RecentSection = ({ children }: { children?: ReactNode }) => (
  <section className="homes-recent" aria-label="Recently read">
    <SectionHeader title="Recently read" level={2} action={<TextLink as={Link} href="/sessions" kind="more" label="Open Sessions" />} />
    {children}
  </section>
);

/** The lower half: on which days which home got new sessions. A home that can't be read says so here, too. */
function RecentlyRead({ page: { rows, recent }, clock: { now, timeZone } }: { page: ProvidersPage; clock: RowClock }) {
  return (
    <RecentSection>
      {recent.length ? (
        <RowList label="Recently read" layout={RECENT}>
          {recent.map((read) => (
            <Row
              key={read.id} className="recent-row" title={read.name}
              lead={<span data-kind={read.kind}><Icon name={read.kind === "new" ? "check" : "alert-triangle"} /></span>}
              tags={<><span className="recent-tool">{labelOf(read.agent)}</span><span className="recent-said">{said(read)}</span></>}
              meta={[read.at ? <Time key="at" value={read.at} now={Math.max(now, read.at)} timeZone={timeZone} format="ago" exact="row" /> : null]}
            />
          ))}
        </RowList>
      ) : <EmptyState text={rows.some((home) => home.state === "reading") ? "Checking the homes" : "No new sessions found"} />}
    </RecentSection>
  );
}

/** `expected`: how many rows each tool will have, for the first load. */
export function ProvidersList({ view, expected = {} }: { view?: Loading<ProvidersPage>; expected?: Partial<Record<SessionAgentId, number>> }) {
  const first = useRef<HTMLElement>(null);
  const panel = useRecordPanel(HOME);
  /** While a home is added: the revision that the list had when the dialog opened, or what it has now. */
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState(NEW_HOME);
  // The view is waited for here alone and goes on to the list as it is: a promise that is there already tells only the first who asks.
  const start = usePageView(view, BLANK);
  // A home that is slow to answer comes in a later view. If that one does not arrive, the list stays and says so.
  const [from, setFrom] = useState(start);
  const [latest, setLatest] = useState(start);
  const next = usePageView(latest?.later, BLANK);
  if (start !== from) {
    setFrom(start);
    setLatest(start);
  } else if (next && next !== latest) setLatest(next);
  const arrived = start && latest;
  // Only the first load has no rows: a refresh keeps the list, with its folds. One that fails did not check the homes.
  const [ready, setReady] = useState(Boolean(arrived));
  const [checked, setChecked] = useState<string>();
  if (arrived && !ready) setReady(true);
  if (arrived && !arrived.error && arrived.asOf !== checked) setChecked(arrived.asOf);
  // Kept while the page is read again, or the dialog would go and take what was typed with it.
  const [revision, setRevision] = useState<string | null>(null);
  if (arrived && !arrived.error && arrived.revision !== revision) setRevision(arrived.revision);
  return (
    <>
      <PageHeading title="System" sub={<HomesChecked key="checked" at={checked} />} />
      {ready ? (
        <ListPage<ProvidersPage>
          view={arrived ?? undefined}
          noun={NOUN}
          layout={LAYOUT}
          fields={{}}
          record={panel.record}
          panel={panel.panel}
          toolbar={(_, __, read) => {
            const page = read as ProvidersPage | undefined;
            return { view: about(page?.scoped ? ABOUT_SCOPED : ABOUT), action: page?.writable ? <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add home</Button> : undefined };
          }}
          groups={{
            of: (home) => home.agent,
            head: (id, _, found) => ({ label: SESSION_AGENTS.find((a) => a.id === id)?.label, count: found.length, level: 2, ref: id === SESSION_AGENTS[0]!.id ? first : undefined }),
          }}
          notes={(read) => <SettingsAlerts skipped={read.skipped} settingsUnread={read.settingsUnread} focusAfter={first} />}
          after={(read, clock) => <RecentlyRead page={read} clock={clock} />}
          row={(home, clock) => (
            <Row
              key={home.id} as={Link} {...panel.link(home.id)} className="home-row" lead={home.name} title={home.folder} note={TODO[home.state]} status={STATE[home.state]}
              meta={[
                <Tag key="reads" label="Sessions" />,
                sessionsFound(home.sessions),
                home.sessions === 0 ? "never" : home.last === null ? null : <Time key="last" value={home.last} {...clock} format="ago" exact="row" />,
              ]}
            />
          )}
        />
      ) : (
        <GroupedLoading noun={NOUN} layout={LAYOUT} toolbar={{ view: about(ABOUT) }} groups={SESSION_AGENTS.map(({ id, label }) => ({ id, label, rows: expected[id] ?? 1 }))} />
      )}
      {/* Once the homes were read, the list draws the section with its lines, and keeps it through a refresh that fails. */}
      {checked ? null : <RecentSection />}
      {adding ? (
        <AddHome
          revision={revision}
          typed={typed}
          onType={setTyped}
          onClose={() => setAdding(false)}
          onAdded={(id) => { setAdding(false); panel.go(id); }}
        />
      ) : null}
    </>
  );
}
