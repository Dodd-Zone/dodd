import type { CSSProperties } from "react";
import { Select } from "@/components/primitives/Select";
import { wordsOf, type ListOption } from "@/lib/pages/list-spec";

/** A filter's dropdown, with its name before the chosen value: "Status: Open". The one place that changes when @dodd/ui has a Select. */
export function FilterSelect({ label, options, value, onChange }: { label: string; options: ListOption[]; value: string | string[]; onChange: (value: string) => void }) {
  const chosen = [value].flat();
  return (
    <div className="dodd-filter" style={{ "--filter-name": JSON.stringify(`${label}: `) } as CSSProperties}>
      {/* A link can name several values: no option matches, and the button names them all. */}
      <Select aria-label={label} options={options} value={chosen.join()} placeholder={wordsOf(options, chosen)} onChange={onChange} />
    </div>
  );
}
