# Dodd workspace template

Copy this folder to where you want your workspace. Keep it outside the core
checkout. Then:

1. `start.bat` and `open.bat`: set `DODD_CORE` to your core checkout.
2. `CLAUDE.md`: point the `@` import at `<core>/CLAUDE.core.md`.
3. `.claude/settings.json`: set the marketplace path to the core checkout, as an
   absolute path.
4. `dodd.config.yaml`: your name, module values, capability map, which jobs run.
5. `content/`: the template ships it with `content/meta/`, the area for Dodd's
   own work (its index `README.md` and the `_template/` folders for initiatives,
   sessions and reviews), so copying this folder brings it. The MCP server
   refuses to start without `content/`.
6. Optional `.env` (see the core's `.env.example`).

The dashboard creates the other folders inside `content/`, and `.dodd/`, as it
needs them.

Keep this folder in its own private git repo if you want history for your
content. Ignore `.env` and `.dodd/`.

Full guide: `<core>/docs/setup.md`.
