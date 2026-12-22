// Every ban once; fixtures/expect.json counts them.
import { Inspector } from "@/components/ui/Inspector";
import { INSPECTOR_MODAL_MAX } from "../ui/Inspector";

export function Bad({ on }: { on: boolean }) {
  return (
    <Inspector>
      {/* eslint-disable-next-line dodd/raw-button */}
      <button type="button">a</button>
      <input />
      <select />
      <textarea />
      <div className="btn primary" />
      <div className={`row tk-row--${on}`} />
      <div style={{ color: "#fff" }} />
      <svg fill="rgb(0 0 0)">{INSPECTOR_MODAL_MAX}</svg>
    </Inspector>
  );
}
