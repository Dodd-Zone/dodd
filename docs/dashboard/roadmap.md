# Roadmap page

Changes to "Roadmaps" and "Ties" in `docs/dashboard.md`:

- A step says "Decide in Review" when a question of its own task waits for you, and "Waiting on you" when the roadmap names an action of yours for that
  task. What a session asked or left behind is at the mission and the project, and at no step (`lib/ties.ts`).
- The browser's tab says the title of the roadmap, mission or task that a page is about, and the title of the task that is open over it.
- The line beside **Refresh** says how many states are known: "40 of 260 pull request states checked, 2 hours ago".
- The texts and titles of a roadmap's files stand without the marks of code, links and emphasis; a link's address stands in brackets behind its words
  (`lib/roadmap-words.ts`). Under "Next" and in its own sections they are formatted, as before.
- When every stream names the same mission, the header says it once and the streams don't.
- A step's task opens beside the steps from 1241 px on, and the search, the filters and the other steps stay usable. In a narrower window it lies over the
  page, and on a phone it is the page. Opening and closing it leaves the page where it was, with the focus back on the step.
