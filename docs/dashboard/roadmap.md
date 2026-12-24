# Roadmap page

Changes to "Roadmaps" and "Ties" in `docs/dashboard.md`:

- A step says "Decide in Review" when a question of its own task waits for you, and "Waiting on you" when the roadmap names an action of yours for that
  task. What a session asked or left behind is at the mission and the project, and at no step (`lib/ties.ts`).
- The browser's tab says the title of the roadmap, mission or task that a page is about, and the title of the task that is open over it.
- The line beside **Refresh** says how many states are known: "40 of 260 pull request states checked, 2 hours ago".
- The texts of a roadmap's files stand without their Markdown marks. Under "Next" and in its own sections they are formatted, as before.
- When all streams that name a mission name the same one, the header says it once and the streams don't.
