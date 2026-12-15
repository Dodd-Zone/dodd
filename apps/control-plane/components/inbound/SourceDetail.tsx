// A source's own failure message (a provider's `detail` beside its plain `error`), folded away under the
// plain sentence. Escaped text only, never HTML. Server-safe: no hooks. Styles: app/styles/inbound.css.

export function SourceDetail({ detail }: { detail?: string | null }) {
  if (!detail) return null;
  return (
    <details className="ib-detail">
      <summary>Details</summary>
      <pre>{detail}</pre>
    </details>
  );
}
