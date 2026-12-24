# Every state of a page: what is new

For the section "Every state of a page" of `docs/dashboard.md`.

- **The parts around every page** (menu, top bar, Search, Capture, More, messages, missing and broken pages, the tab's title,
  old addresses) have their states in `e2e/lab/states/shell.mjs`, under the rows S01 to S12.
- **A part that only a phone has, or only a wide window:** `only: "phone"` or `only: "wide"`, for a state or for all of a
  page. The command leaves out the other widths, and names the states that are then left without one.
- **A page that has to break:** `breaks: "<message>"` names the one error in the browser that the state makes itself. Any other still
  counts as a fault.
- **A low window:** `height: 360` makes the window that high, and the picture shows the window, not all there is to scroll.
