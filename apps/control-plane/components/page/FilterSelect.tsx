import { Select } from "@dodd/ui";
import type { ListOption } from "@/lib/pages/list-spec";

/** A filter's dropdown, with its name before the chosen value: "Status: Open". A link can name several values: the button names them all, and its tip too, as they can be too long for it. */
export function FilterSelect({ label, options, value, onChange }: { label: string; options: ListOption[]; value: string | string[]; onChange: (value: string) => void }) {
  const all = Array.isArray(value) && value.length > 1 ? value.map((v) => options.find((o) => o.value === v)?.label ?? v).join(", ") : undefined;
  return <Select label={label} title={all} options={options} value={value} onValueChange={onChange} />;
}
