"use client";

// The "W" switch next to the search box: whole words only. It is a plain
// checkbox in the GET form (word=1), so it works without script; with script,
// flipping it re-runs a search that is already typed.
export function WordToggle({ checked, className }: { checked: boolean; className?: string }) {
  return <label className={className} title="Match whole words only">
    <input type="checkbox" name="word" value="1" defaultChecked={checked} aria-label="Match whole words only"
      onChange={(e) => { const form = e.currentTarget.form, q = form?.elements.namedItem("q"); if (form && q instanceof HTMLInputElement && q.value.trim()) form.requestSubmit(); }} />
    <span aria-hidden="true">W</span>
  </label>;
}
