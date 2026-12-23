import { Select } from "@dodd/ui";
import type { ListOption } from "@/lib/pages/list-spec";

/** A filter's dropdown, with its name before the chosen value: "Status: Open". A link can name several values: the button names them all. */
export function FilterSelect({ label, options, value, onChange }: { label: string; options: ListOption[]; value: string | string[]; onChange: (value: string) => void }) {
  return <Select label={label} options={options} value={value} onValueChange={onChange} />;
}
