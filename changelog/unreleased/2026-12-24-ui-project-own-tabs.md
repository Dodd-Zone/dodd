---
type: Changed
summary: "A project's own reports and app show what is in the file now, take the height they need, and say what is wrong when they can't be shown."
---

## What changed
**A project's reports**
- An open report shows the new text when its file changed, at the latest when the page is read again. The report and the time, size and hash above it are always from the same version.
- A report is as tall as what is in it: no empty space under a short one, no second scrollbar in a long one. A report whose styles use the window (`100vh`) is as tall as the window.
- A report that doesn't load says so after 5 seconds, with Retry. A missing file is named in the tab's own place. A report that draws itself with a script says that this part is missing.

**A project's app**
- The bar over an app has its name, a link to App access and a fold "What it may do". The app is as tall as the window and scrolls inside.
- The App tab opens also before the app is approved and says "Waiting for approval", with a link to Review. It also says when another version waits.
- An app that is approved again while it is open is loaded anew. Before, the page said that the app had tried to leave, and closed it.
- The questions before a link opens or a request leaves this computer are real dialogs: Escape cancels, the focus starts on Cancel, and a double click no longer declines the question that it opened.

**Both**
- A report or app that has just opened takes presses. Before, it now and then did nothing until you loaded it again.
- A project that opens with a page that can't be shown says why the Overview is there.
