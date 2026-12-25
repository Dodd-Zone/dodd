# Licences and contributing

## Licences of what a download contains

Dodd's own code is MIT ([LICENSE](../LICENSE)). A download also carries other
people's work, each under its own licence:

| What | Licence | Its text |
| --- | --- | --- |
| Inter, Space Grotesk and JetBrains Mono (the dashboard's fonts) | SIL Open Font License 1.1 | `apps/control-plane/app/fonts/OFL-*.txt` |
| Tabler Icons (a copied subset) | MIT | [packages/ui/vendor/tabler/LICENSE](../packages/ui/vendor/tabler/LICENSE) |
| `drizzle-orm` | Apache-2.0 | in the installed package |
| `node-cron`, `yaml` | ISC | in the installed package |
| `@modelcontextprotocol/sdk`, `better-sqlite3`, `cron-parser`, `js-yaml`, `marked`, `next`, `react`, `react-dom`, `server-only`, `tsx`, `zod` | MIT | in the installed package |

The libraries above are the direct ones. They bring their own dependencies; to
list every runtime package with its licence, run `pnpm licenses list --prod` in a
source checkout.

The pictures in this documentation use the same three fonts
(`docs/assets/src/fonts/`).

## Rules for contributors

- [Contributing guide](https://github.com/Dodd-Zone/.github/blob/main/CONTRIBUTING.md):
  how to report and propose.
- [CLAUDE.md](../CLAUDE.md): the rules for changing this repository.
- [shipping.md](shipping.md): where a change goes, the pull request and the release.
- [maintenance.md](maintenance.md): the checks to run.
