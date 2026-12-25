---
type: Fixed
summary: "An agent can run a PowerShell script of Dodd or of a pack with `-ExecutionPolicy Bypass` again."
---

## What changed
- Dodd's guard stopped `powershell -ExecutionPolicy Bypass -File <script>` when the script was one of the installed Dodd or
  of an installed pack: it took "Bypass" for the program. It reads PowerShell's own options now. A command behind these
  options is judged as before.
