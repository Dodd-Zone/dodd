"use client";

// Register + inspector v2 (v0.53 step R4; frames 0160, 0158, 0113, 0153, 0164,
// 0154): the default anatomy of a list page. Review, Tasks, Inbox, Inbound,
// Missions, Roadmaps, Library and Sessions adopt it in their own steps.
//
//   1241px and up  a persistent two-pane split, full height, no page cards:
//                  the list on the left, the inspector a pane on the right.
//                  The first row is selected when the address names none.
//   761-1240px     the list alone; a chosen record opens as a sheet from the
//                  right (modal).
//   760px and less the list alone; a chosen record is a full detail page with
//                  Back (modal, over the tab bar).
//
// The record is in the address (?task=, ?mission=, ?note=; `param`), through
// lib/use-detail-param.ts: a link, a reload and Back agree with the screen.
// The first-row default is never written to the address. Up/Down (and
// Home/End) on a row move the selection beside the list (the address is
// replaced, not pushed); on a sheet or phone width they move focus, and Enter
// opens. Escape or ✕ closes; closed on a desktop, the list takes the full
// width until a row is chosen again.
//
// ---- Usage (a page step adopting it) ----
//
//   import { RegisterSplit, RegisterTable } from "@/components/register/RegisterSplit";
//   import { RegisterInspector, InspectorSection, InspectorFacts } from "@/components/register/RegisterInspector";
//
//   <RegisterSplit
//     label="Tasks"                 // names the list region
//     param="task"                  // ?task=<id>
//     ids={rows.map((r) => r.id)}   // in the order the list shows them
//     backLabel="Tasks"             // the phone's Back
//     toolbar={<Filters />}         // one row above the list (optional)
//     notice={partial ? "Inbound could not be read in full." : null}
//     empty={<EmptyState ... />}    // when ids is empty
//     list={() => (
//       <RegisterTable
//         rows={rows}
//         rowId={(r) => r.id}
//         columns={[
//           { id: "key", header: "Key", cell: (r) => <RegisterRowLink id={r.id}>{r.id}</RegisterRowLink>, mono: true },
//           { id: "title", header: "Title", cell: (r) => r.title, primary: true },
//           { id: "due", header: "Due", cell: (r) => r.due, hideInSplit: true, hideOnPhone: true },
//         ]}
//       />
//     )}
//     inspector={(id) => {
//       const t = byId.get(id);
//       if (!t) return <RegisterInspector title="Not found">No task {id}.</RegisterInspector>;
//       return (
//         <RegisterInspector recordKey={t.id} tag={<StatusTag ... />} title={t.title} meta="AI · P2 · due Nov 24"
//           actions={<Button variant="primary">Mark done</Button>} actionNote="Marks it done; Undo for 5 seconds.">
//           <InspectorFacts items={[{ label: "Status", value: "Doing" }, { label: "Who", value: "AI" }]} />
//           <InspectorSection label="Notes">...</InspectorSection>
//         </RegisterInspector>
//       );
//     }}
//   />
//
// A page with its own rows (R3's register table, groups, cards) skips
// RegisterTable and spreads `reg.rowProps(id)` on each row element instead:
// `list={(reg) => rows.map((r) => <tr key={r.id} {...reg.rowProps(r.id)}>...</tr>)}`.
// The page's root should fill the canvas (a flex column or height: 100%), the
// split takes the rest. `shallow` is for a page whose server render does not
// read the record (as in use-detail-param). `keepUnlisted` keeps a deep-linked
// record open when the filters hide its row; without it, an address naming a
// record the list does not have is replaced without the parameter.
//
// Use `shallow` wherever the page's server render does not read the record:
// without it every arrow press beside the list is a router.replace, a server
// render per row. Escape beside the list is heard on the whole document (as
// in v1): a page popover or menu that closes on Escape must call
// preventDefault, or the inspector closes with it. It reads the address with
// useSearchParams, so a statically rendered page wraps it in <Suspense>.
// The v1 Inspector and RegisterLayout (components/ui) stay until every page
// has moved; do not mix the two on one page.
//
// Styles: app/styles/register.css. Logic: ./selection.ts. Pinned by
// scripts/register-split.selftest.ts.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDetailParam, withoutParam } from "@/lib/use-detail-param";
import { PAGE_MAX, SPLIT_MIN, isStepKey, recordHref, resolveSelection, stepSelection, type Selection, type SplitMode } from "./selection";

// ---------------------------------------------------------------------------
// Context: what the list rows and the inspector need from the split.

export interface RowProps {
  "data-register-row": string;
  "data-selected"?: "";
  "aria-current"?: "true";
  tabIndex: 0 | -1;
  onClick: (e: MouseEvent<HTMLElement>) => void;
}

export interface RegisterApi {
  mode: SplitMode;
  /** The record in the inspector, or null. */
  selectedId: string | null;
  /** The first-row default (shown beside the list only). */
  implicit: boolean;
  /** Spread on each row element. */
  rowProps: (id: string) => RowProps;
  /** The record's address, for a real link in the row. */
  href: (id: string) => string;
  /** Choose a record (a click, Enter). */
  select: (id: string) => void;
  /** Close the inspector (✕, Escape, the phone's Back). */
  close: () => void;
  backLabel: string;
}

const RegisterContext = createContext<RegisterApi | null>(null);

/** The split's state, for components inside it (RegisterInspector, RegisterRowLink, a page's own row). */
export function useRegister(): RegisterApi | null {
  return useContext(RegisterContext);
}

// ---------------------------------------------------------------------------
// The viewport form, kept in step with the CSS breakpoints. The server and the
// first client render assume the desktop split; CSS hides what does not apply
// until the browser says otherwise.

const QUERIES = [`(min-width: ${SPLIT_MIN}px)`, `(max-width: ${PAGE_MAX}px)`];

function subscribe(on: () => void) {
  const qs = QUERIES.map((q) => window.matchMedia(q));
  qs.forEach((q) => q.addEventListener("change", on));
  return () => qs.forEach((q) => q.removeEventListener("change", on));
}
function snapshot(): SplitMode {
  if (window.matchMedia(QUERIES[0]).matches) return "split";
  return window.matchMedia(QUERIES[1]).matches ? "page" : "sheet";
}
const serverSnapshot = (): SplitMode => "split";

export function useSplitMode(): SplitMode {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

// ---------------------------------------------------------------------------

const INTERACTIVE = "a,button,input,select,textarea,label,summary,[role=button],[role=checkbox],[role=switch],[contenteditable='true']";
const TYPING = "input,textarea,select,[contenteditable=''],[contenteditable='true']";

export interface RegisterSplitProps {
  /** Names the list region. */
  label: string;
  /** The address parameter that names the record (task, mission, note). */
  param: string;
  /** Row ids in the order the list shows them. */
  ids: readonly string[];
  /** The list: rows carry `reg.rowProps(id)`. Called only when `ids` is not empty. */
  list: (reg: RegisterApi) => ReactNode;
  /** The inspector for a record: a <RegisterInspector>. */
  inspector: (id: string, reg: RegisterApi) => ReactNode;
  /** One control row above the list (filters, a segmented switch). */
  toolbar?: ReactNode;
  /** A line above the list: a source read in part, a stale cache. */
  notice?: ReactNode;
  /** Shown instead of the list when `ids` is empty. */
  empty?: ReactNode;
  /** The phone's Back reads this (the page's name). */
  backLabel?: string;
  /** Select the first row on a desktop when the address names none (default true). */
  defaultFirst?: boolean;
  /** Keep a record the address names open even when its row is filtered out. */
  keepUnlisted?: boolean;
  /** The page's server render does not read the record: write the address without a fetch. */
  shallow?: boolean;
}

export function RegisterSplit({ param, shallow = false, ...rest }: RegisterSplitProps) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const detail = useDetailParam(param, { shallow });
  const mode = useSplitMode();
  const [dismissed, setDismissed] = useState(false);

  const selection = resolveSelection({
    ids: rest.ids,
    requested: detail.value,
    keepUnlisted: rest.keepUnlisted,
    defaultFirst: rest.defaultFirst ?? true,
    dismissed,
  });

  const query = params.toString();
  const href = useCallback((id: string) => recordHref(pathname, query, param, id), [pathname, query, param]);

  const select = useCallback(
    (id: string) => {
      setDismissed(false);
      detail.open(id);
    },
    [detail],
  );

  // Moving with the keys beside the list replaces the address: one Back still leaves the page.
  const move = useCallback(
    (id: string) => {
      setDismissed(false);
      const to = href(id);
      if (shallow) window.history.replaceState(null, "", to);
      else router.replace(to, { scroll: false });
    },
    [href, router, shallow],
  );

  const close = useCallback(() => {
    if (mode === "split") setDismissed(true);
    if (detail.value) detail.close();
  }, [detail, mode]);

  // An address naming a record the list does not have (a stale link, a filter that hides it) is cleaned up,
  // so the next row click pushes an entry and Back closes it. Not while the list is empty (still loading).
  const stale = detail.value !== null && !rest.keepUnlisted && rest.ids.length > 0 && !rest.ids.includes(detail.value);
  useEffect(() => {
    if (!stale) return;
    const to = withoutParam(window.location.href, param, window.location.href);
    if (shallow) window.history.replaceState(null, "", to);
    else router.replace(to, { scroll: false });
  }, [stale, param, shallow, router]);

  return <RegisterSplitView {...rest} mode={mode} selection={selection} href={href} onSelect={select} onMove={move} onClose={close} />;
}

/** The split without the router: what RegisterSplit renders, given its state. Exported for the selftest. */
export function RegisterSplitView({
  label,
  ids,
  list,
  inspector,
  toolbar,
  notice,
  empty,
  backLabel = "Back",
  mode,
  selection,
  href,
  onSelect,
  onMove,
  onClose,
}: Omit<RegisterSplitProps, "param" | "shallow" | "defaultFirst" | "keepUnlisted"> & {
  mode: SplitMode;
  selection: Selection;
  href: (id: string) => string;
  onSelect: (id: string) => void;
  onMove: (id: string) => void;
  onClose: () => void;
}) {
  const listRef = useRef<HTMLElement | null>(null);
  // The first-row default exists only beside the list.
  const shown = selection.id !== null && (mode === "split" || !selection.implicit) ? selection.id : null;
  // The row that takes Tab: the selected one, else the first.
  const anchor = shown !== null && ids.includes(shown) ? shown : ids[0] ?? null;

  const rowProps = (id: string): RowProps => ({
    "data-register-row": id,
    ...(id === shown ? { "data-selected": "" as const, "aria-current": "true" as const } : {}),
    tabIndex: id === anchor ? 0 : -1,
    onClick: (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      // A control inside the row (a checkbox, a menu) does its own thing; the row link is handled by RegisterRowLink.
      const hit = (e.target as Element).closest(INTERACTIVE);
      if (hit && hit !== e.currentTarget && e.currentTarget.contains(hit)) return;
      onSelect(id);
    },
  });

  const focusRow = (id: string) => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-register-row="${CSS.escape(id)}"]`);
    row?.focus();
    row?.scrollIntoView?.({ block: "nearest" });
  };

  // Closing beside the list leaves the keyboard on the record's row (from ✕, or Escape with focus in the
  // inspector or nowhere); focus already in the list stays where it is. The modal forms return focus to
  // their opener themselves (lib/use-modal-focus.ts).
  const close = () => {
    const id = shown;
    const active = document.activeElement;
    const inList = active instanceof Node && !!listRef.current?.contains(active);
    onClose();
    if (mode === "split" && id && !inList) setTimeout(() => focusRow(id), 0);
  };

  const api: RegisterApi = { mode, selectedId: shown, implicit: selection.implicit, rowProps, href, select: onSelect, close, backLabel };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as Element;
    if (t.closest(TYPING)) return;
    const row = t.closest<HTMLElement>("[data-register-row]");
    if (!row) return;
    const at = row.dataset.registerRow ?? null;
    if ((e.key === "Enter" || e.key === " ") && t === row) {
      e.preventDefault();
      if (at) onSelect(at);
      return;
    }
    if (!isStepKey(e.key)) return;
    const next = stepSelection(ids, at, e.key);
    e.preventDefault();
    if (!next) return;
    if (mode === "split") onMove(next);
    focusRow(next);
  };

  // A deep-linked record's row is scrolled into view beside the list once.
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || !shown || selection.implicit) return;
    scrolled.current = true;
    listRef.current?.querySelector<HTMLElement>(`[data-register-row="${CSS.escape(shown)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [shown, selection.implicit]);

  return (
    <RegisterContext.Provider value={api}>
      <div className="rg-split" data-mode={mode} data-open={shown !== null ? "" : undefined} data-implicit={shown !== null && selection.implicit ? "" : undefined}>
        <section ref={listRef} className="rg-list" role="region" aria-label={label} onKeyDown={onKeyDown}>
          {toolbar ? <div className="rg-toolbar">{toolbar}</div> : null}
          {notice ? (
            <p className="rg-notice" role="status">
              {notice}
            </p>
          ) : null}
          <div className="rg-rows">{ids.length ? list(api) : empty ?? null}</div>
        </section>
        {shown !== null ? inspector(shown, api) : null}
      </div>
    </RegisterContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// The row's link: a real address (open in a new tab, copy), handled in place on a plain click.

export function RegisterRowLink({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  const reg = useRegister();
  if (!reg) return <span className={className}>{children}</span>;
  return (
    <a
      href={reg.href(id)}
      className={className ? `rg-row-link ${className}` : "rg-row-link"}
      tabIndex={-1}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        reg.select(id);
      }}
    >
      {children}
    </a>
  );
}

// ---------------------------------------------------------------------------
// A plain register table for pages without their own rows: column headers,
// 1px rules, keys in mono, optional group rows ("MISSIONS · 4").

export interface RegisterColumn<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Mono text (keys, times, counts, status words). */
  mono?: boolean;
  /** Right-aligned (times, counts). */
  end?: boolean;
  /** A CSS width for the column (e.g. "120px", "30%"). */
  width?: string;
  /** The row's title: on a phone it takes a line of its own under the other cells. */
  primary?: boolean;
  /** Left out while the inspector sits beside the list, so the rest stay readable (0188). */
  hideInSplit?: boolean;
  /** Left out on a phone (760px and less), where a row shows the key, a tag or two and the title. */
  hideOnPhone?: boolean;
}

/** The columns shown in a form: hidden ones are left out of the table, not styled away (a fixed-layout table keeps their width). */
export function visibleColumns<T>(columns: RegisterColumn<T>[], mode: SplitMode | undefined, open: boolean): RegisterColumn<T>[] {
  return columns.filter((c) => !(c.hideInSplit && mode === "split" && open) && !(c.hideOnPhone && mode === "page"));
}

export function RegisterTable<T>({
  rows,
  rowId,
  columns: all,
  group,
  caption,
}: {
  rows: readonly T[];
  rowId: (row: T) => string;
  columns: RegisterColumn<T>[];
  /** The group a row belongs to; a group row is drawn where it changes, with its count. */
  group?: (row: T) => { id: string; label: ReactNode } | null;
  /** For screen readers: what the table lists. */
  caption?: string;
}) {
  const reg = useRegister();
  const columns = visibleColumns(all, reg?.mode, reg?.selectedId != null);
  const counts = new Map<string, number>();
  if (group) for (const r of rows) {
    const g = group(r);
    if (g) counts.set(g.id, (counts.get(g.id) ?? 0) + 1);
  }
  let lastGroup: string | null = null;
  const body: ReactNode[] = [];
  for (const r of rows) {
    const id = rowId(r);
    const g = group?.(r) ?? null;
    if (g && g.id !== lastGroup) {
      lastGroup = g.id;
      body.push(
        <tr key={`group:${g.id}`} className="rg-group">
          <th colSpan={columns.length} scope="colgroup">
            {g.label} · {counts.get(g.id)}
          </th>
        </tr>,
      );
    }
    const props = reg?.rowProps(id);
    body.push(
      <tr key={id} className="rg-row" {...props}>
        {columns.map((c) => (
          <td key={c.id} className={cellClass(c)} data-primary={c.primary ? "" : undefined}>
            {c.cell(r)}
          </td>
        ))}
      </tr>,
    );
  }
  return (
    <table className="rg-table">
      {caption ? <caption className="sr-only">{caption}</caption> : null}
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.id} scope="col" className={cellClass(c)} style={c.width ? { width: c.width } : undefined}>
              {c.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{body}</tbody>
    </table>
  );
}

function cellClass<T>(c: RegisterColumn<T>): string | undefined {
  const cls = [c.mono ? "rg-mono" : "", c.end ? "rg-end" : ""].filter(Boolean).join(" ");
  return cls || undefined;
}
