import { Button } from "@/components/ui/Button";
import { RegisterInspector } from "@/components/register/RegisterInspector";

export function Good() {
  return (
    <RegisterInspector title="t">
      <Button className="dodd-row" style={{ color: "var(--fg)" }}>
        <a href="#add">ok</a>
      </Button>
    </RegisterInspector>
  );
}
