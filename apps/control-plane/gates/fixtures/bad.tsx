// Every ban once; fixtures/expect.json counts them.
import { Inspector } from "@/components/ui/Inspector";
import { INSPECTOR_MODAL_MAX } from "../ui/Inspector";
import "./Inspector.js";

const cls = `card${primary ? "" : " dodd-x"}`;
export const lazy = () => import("@/components/ui/Inspector");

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
      {React.createElement("button", { type: "button" })}
      <div className={cls} style={{ border: on ? "1px solid red" : "none" }} />
      <circle fill="white" />
    </Inspector>
  );
}
