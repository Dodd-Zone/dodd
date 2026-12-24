---
type: Changed
summary: "A project's own reports and app show what is in the file now, take the height they need, and say what is wrong when they can't be shown."
---

## What changed
**A project's reports**
- When the file of an open report changes, a line above it says that there is a newer version, with **Show it**. The report you read is not replaced by itself, and what is said about it is of the version you read.
- **Show it** and **Reload** keep the page where you are. Folds that you opened in the report close.
- A report is as tall as what is in it, up to 100,000 pixels, also on a phone: no empty space under a short one, no second scrollbar in a long one. A report whose styles use the window (`100vh`) is as tall as the window.
- A report that doesn't load says so after 5 seconds, with Retry. A report that draws itself with a script says that this part is missing.
- A missing file is named in the tab's own place. A file that goes missing while its report is open leaves the report there, with a line above it.

**A project's app**
- The bar over an app has its name, a link to App access and a fold "What it may do". The app is as tall as the window and scrolls inside.
- The App tab opens also before the app is approved and says "Waiting for approval", with a link to Review. It also says when another version waits.
- An app that is approved again while it is open is loaded anew. Before, the page said that the app had tried to leave, and closed it.
- When the first press in an app was so quick that its request had to be refused, the page says so and asks to press again. Retry really loads the app again.
- What an app may not do is said in the words of App access.
- The questions before a link opens or a request leaves this computer are real dialogs: Escape cancels, the focus starts on Cancel, two at once come one after the other, and a double click no longer declines the question that it opened.

**Both**
- A report or app that has just opened takes presses. Before, it now and then did nothing until you loaded it again.
- A link that Dodd can't open says what to do. A plain `http:` address is shown, with a button to copy it.

**From 0.65**
- A page of a project with the id `missions`, `roadmaps`, `context` or `configuration`, which are Dodd's own tabs now, keeps its name and its place under another id, and the project page says so.
- An HTML file in the project's folder with such a name, such as `missions.html`, has another id too; `ui.defaultTab` still leads to it.
- A project that opens with a page that can't be shown says why the Overview is there.
