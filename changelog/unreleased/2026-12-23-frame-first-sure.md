---
type: Fixed
summary: "A dashboard page's menu and title no longer wait for the counters on a busy machine."
---

## What changed

The counters in the menu were put off by a fixed 50 ms so that the frame of the page could leave first.
While the machine was busy that time could run out with the frame still in the server, and the page then
waited for every counter. They are now worked out once the frame, and the data the browser needs to take
it over, have been written to the connection.
