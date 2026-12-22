/** Flip the n-th checklist item in a body. */
export function toggleChecklist(body: string, index: number): string {
  let n = -1;
  let fenced = false;
  return body
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      if (fenced) return line;
      const m = line.match(/^(\s*[-*]\s+\[)([ xX])(\]\s+.*)$/);
      if (!m) return line;
      n += 1;
      return n === index ? `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}` : line;
    })
    .join("\n");
}

/** The checklist items of a body, in the order toggleChecklist counts them. */
export function checklistItemsOf(body: string): { text: string; done: boolean }[] {
  const checklistItems: { text: string; done: boolean }[] = [];
  let fenced = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const m = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (!m) continue;
    checklistItems.push({ done: m[1] !== " ", text: m[2] });
  }
  return checklistItems;
}
