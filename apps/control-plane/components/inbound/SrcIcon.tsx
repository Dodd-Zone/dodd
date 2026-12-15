// Small source-icon chip (.src-icon[data-src=...]) — colored via globals.css.
// Ports dom.js srcIcon(): a single-letter badge per inbound source.

const LETTERS: Record<string, string> = {
  jira: "J",
  github: "G",
  slack: "S",
  cal: "C",
};

export function SrcIcon({ src }: { src: string }) {
  return (
    <span className="src-icon" data-src={src}>
      {LETTERS[src] || "?"}
    </span>
  );
}
