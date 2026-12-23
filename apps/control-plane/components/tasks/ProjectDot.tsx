/** A project's colour, in the task settings. */
export function ProjectDot({ color }: { color?: string }) {
  return <span className="tk-pdot" style={color ? { background: color } : undefined} aria-hidden="true" />;
}
