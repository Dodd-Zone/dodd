/** The empty state of a workspace with no tasks (design review N8): one sentence and the one way to add one. The add field
 *  is above the list on a desktop and behind "Add & filter" on a phone (tasks.css): say only the one that is true. */
export function NoTasksYet({ className = "" }: { className?: string }) {
  return (
    <p className={`tk-empty ${className}`}>
      No tasks yet.{" "}
      <span className="tk-wide-only">Add one in the field above.</span>
      <span className="tk-narrow-only">Add one with Add &amp; filter.</span>
    </p>
  );
}
