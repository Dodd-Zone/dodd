---
type: Changed
summary: "A project's own reports and app show what is in the file now, and say what is wrong when they can't be shown."
---

## What changed
**A project's reports**
- An open report follows its file: the text and what is said about it, such as when it changed, are always of the same version.
- A report that doesn't load says so after 5 seconds, with Retry. One that draws itself with a script says that this part is missing.
- A missing file is named in the tab's own place.

**A project's app**
- The App tab opens also before the app is approved and says "Waiting for approval", with a link to Review. It also says when another version waits.
- An app that is approved again while it is open is loaded anew. Before, the page said that the app had tried to leave, and closed it.
- When the first press in an app was so quick that its request had to be refused, the page says so and asks to press again. Before, nothing happened.
- "Load it again" did nothing; Retry really loads the app again.
- What an app may not do is said in the words of App access, and no longer as "no longer allowed" when it never was.
- The questions before a link opens or a request leaves this PC are real dialogs: Escape cancels, the focus starts on Cancel, and two at once come one after the other.

**From 0.65**
- A page of a project with the id `missions`, `roadmaps`, `context` or `configuration`, which are Dodd's own tabs now, keeps its name and its place under another id, and the project page says so.
- An HTML file in the project's folder with such a name, such as `missions.html`, has another id too; `ui.defaultTab` still leads to it.
- A project that opens with a page that can't be shown says why the Overview is there.
