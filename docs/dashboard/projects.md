# Add project

It belongs under "Projects" in [dashboard.md](../dashboard.md), until the two are put together.

**Add project** (`components/projects/AddProject.tsx`) is one dialog for the list of projects and for Task settings: name, key
(suggested from the name), description and folder. It writes the project into `content/tasks/settings.yaml` (`POST /api/tasks/projects`);
from the list the settings of the new project open after it. A key or a name that already names another project is refused,
also when only a `project.yaml` has it. What is typed stays in the browser until the project is made or discarded.
What a project is about and its other folders are set in Task settings.

A long description takes at most two lines in the list.
