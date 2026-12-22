import { Button } from "@/components/ui/Button";
import { RegisterInspector } from "@/components/register/RegisterInspector";

export const lazy = () => import("@/components/register/RegisterInspector");
export const copyBuffer = () => document.createElement("textarea");

export function Good() {
  return (
    <RegisterInspector title="t">
      <Button className="dodd-row" style={{ color: "var(--fg)" }}>
        <a href="#add">ok</a>
        <svg fill="url(#fade)" stroke="url(#abc)" />
        <div className={`dodd-${kind}s-open`} />
        <div className={tab === "session-log" ? "dodd-on" : ""} style={{ whiteSpace: "nowrap", color: "var(--red)" }} />
        <Chip color={tone === "red" ? "danger" : "info"} />
      </Button>
    </RegisterInspector>
  );
}
