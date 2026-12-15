// Every Library page sits under one heading with its tabs. The page below the
// tabs fills the rest of the window and scrolls on its own.

import { LibraryTabs } from "@/components/library/LibraryTabs";

export default function LibraryLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="libpage">
      <LibraryTabs />
      <div className="libpage-body">{children}</div>
    </div>
  );
}
