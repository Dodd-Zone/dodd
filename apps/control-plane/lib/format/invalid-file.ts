// Why a settings, module or job file is not valid, in a sentence. The YAML parser quotes the line that it can't read, and a setting of any
// module can stand in it, so only the place is said. The schema names a key and the kinds of value (packages/job-config, `formatZodError`).
// Pure; pinned by scripts/versions.selftest.ts.

const KIND: Record<string, string> = { array: "a list", string: "a text", number: "a number", int: "a whole number", boolean: "true or false", object: "a group of settings", record: "a group of settings", null: "empty" };
const kind = (word: string) => KIND[word] ?? word;

/** One line of the schema's answer: "moduleRoots: Invalid input: expected array, received number". */
function problem(line: string): string {
  const [, key, said] = /^(\S+): (.+)$/.exec(line) ?? [];
  if (!key || !said) return line;
  const name = key === "(root)" ? "the file" : `"${key}"`;
  const [, expected, received] = /expected (\w+), received (\w+)/.exec(said) ?? [];
  if (received === "undefined") return `${name} is missing`;
  if (expected && received) return `${name} has to be ${kind(expected)}, and it is ${kind(received)}`;
  const choice = /expected one of (.+)$/.exec(said)?.[1];
  if (choice) return `${name} has to be one of ${choice.replaceAll('"', "").replaceAll("|", ", ")}`;
  const unknown = /^Unrecognized keys?: (.+)$/.exec(said)?.[1];
  if (unknown) return `${unknown} is no setting that this core knows`;
  return `${name}: ${said}`;
}

/** Null for a message that is about something else. */
export function invalidInWords(message: string): string | null {
  const [, list] = /^Invalid [^\n]*:\n([\s\S]+)$/.exec(message) ?? [];
  if (list) {
    const all = list.split("\n").map((line) => line.replace(/^\s*- /, "").trim()).filter(Boolean).map(problem);
    const text = `${all.slice(0, 3).join("; ")}${all.length > 3 ? `; and ${all.length - 3} more` : ""}.`;
    return text[0]!.toUpperCase() + text.slice(1);
  }
  const place = /at line (\d+), column (\d+)/.exec(message);
  return place ? `It is not valid YAML at line ${place[1]}, column ${place[2]}.` : null;
}
