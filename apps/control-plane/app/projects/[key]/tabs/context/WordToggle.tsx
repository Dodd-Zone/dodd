"use client";

// The GET form accepts word=1 without script. With script, re-run an existing search.
export function WordToggle({ checked, className }: { checked: boolean; className?: string }) {
  return (
    <label className={className}>
      <input
        type="checkbox"
        name="word"
        value="1"
        defaultChecked={checked}
        onChange={(e) => {
          const form = e.currentTarget.form;
          const query = form?.elements.namedItem("q");
          if (form && query instanceof HTMLInputElement && query.value.trim()) form.requestSubmit(form.querySelector<HTMLButtonElement>("button[type=submit]")); // the button brings the name of the tab
        }}
      />
      Whole words
    </label>
  );
}
