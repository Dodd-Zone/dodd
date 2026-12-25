# Lessons `/library/lessons`

What your agents have learned, and whether it helps. What a lesson is and how one gets to a session: [lessons.md](../lessons.md).

| Group | Meaning |
| --- | --- |
| Waiting for approval | No session gets it yet |
| Recurring | The problem came back since the lesson was last made stronger |
| Working | It is delivered and the problem hasn't come back |
| Never used | No session ever got it: its triggers may not match |
| Not in use | Superseded or retired |

- **An open lesson** has its text, how and when sessions get it, every recurrence and its sources. **Mark verified** sets `last_verified`. When the problem came back although a session had got the lesson, **Give it to every session** or **Ask before matching tool calls** can make it stronger; it asks first and counts at once.
- **New ones and changes** are decided in Review (`/review?kind=candidate`, `/review?kind=lesson`); this page only links there.
- **"–" and Unknown:** the log of deliveries (`.dodd/lessons/fired.jsonl`) or the queue can't be read. Without an approval on this computer no lesson is used; Review offers **Approve current set**.
- Routes: `GET /api/lesson?id=`; `POST /api/lessons/<id>` with `action: "approve"` and `POST /api/lessons` with `approve-current`, only from the dashboard's page.
