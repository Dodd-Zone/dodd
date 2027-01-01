---
type: Fixed
summary: "After **Update now** or **Restart** in the dashboard, scheduled jobs run again and agents reach Dodd's tools, as after `dodd start`."
---

## What changed

- Before, the dashboard came back without its scheduler and without the shared tool server, until the next `dodd stop` and `dodd start`.
- `DODD_SCHEDULER=0` and `DODD_MCP_HTTP=0` that you set yourself still hold after the button. On Windows, set them for your user, not only in one window.
- A job or an agent that the dashboard starts no longer gets these two settings from it, so a `dodd start --restart` typed there brings everything back too.

## Upgrade steps

- **After:** if you came from 0.66.3 or older with **Update now** in the dashboard, run `dodd stop` and then `dodd start` once in a terminal. That update is still run by the old version, which leaves the scheduler and the tool server off. The **Restart** button is not enough. If Dodd ran without a window, use `dodd start --background`.
