import Link from "next/link";
import type { MouseEvent } from "react";
import { Icon, type IconName } from "@dodd/ui";

export interface ViewTab {
  id: string;
  label: string;
  icon: IconName;
  /** The same list in this view. */
  href: string;
}

/** The ways to look at a list, in its toolbar: flat text tabs, the chosen one underlined. Each is an address, so it opens in a new tab, too. */
export function ViewTabs({ views, current, onSelect }: { views: ViewTab[]; current: string; onSelect: (id: string) => void }) {
  const press = (id: string) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault(); // what is read already is drawn the other way, without asking the server
    if (id !== current) onSelect(id); // the view that is open keeps its grouping
  };
  return (
    <nav aria-label="View" className="dodd-view-tabs">
      {views.map(({ id, label, icon, href }) => (
        <Link key={id} href={href} prefetch={false} className="dodd-focus" aria-current={id === current ? "page" : undefined} onClick={press(id)}>
          <Icon name={icon} />
          {label}
        </Link>
      ))}
    </nav>
  );
}
