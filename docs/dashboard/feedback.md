# Feedback `/system?tab=feedback`

What you or an agent wrote down as wrong or missing in Dodd. **Nothing is sent anywhere.** The dialog opens from the menu's footer, from More on a phone and from the palette.

- **Yours** is kept at once. **An agent's** (MCP tool `feedback_report`) waits in [Review](review.md) until you keep or reject it; at most 20 wait.
- **The dialog** adds the page you came from and technical details (Dodd's version, the system, public packs, the last errors as route and status). You see them and can change or empty them. They hold no token, folder, name of a person, task or project. A picture is only one that you
  choose.
- What you typed stays until you keep the report or press **Cancel**.

A report is a folder `.dodd/feedback/<id>/` with `report.json` and perhaps a picture (PNG, JPEG or WebP, up to 5 MB). Kinds: `looks-wrong`, `doesnt-work`, `confusing`, `missing`, `idea`.

| Route | What it does |
| --- | --- |
| `GET /api/feedback?kind=&who=me\|agent&status=waiting\|kept&q=` | `{ reports, total, all, unread }`; `unread` has damaged ones, which can only be rejected |
| `GET /api/feedback/<id>`, `…/image` | One report; its picture |
| `POST /api/feedback/<id>` | `{ action: "keep" \| "reject", expected: <digest> }`, only from the dashboard's page; reject deletes for good |
