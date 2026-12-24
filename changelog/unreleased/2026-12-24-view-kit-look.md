---
type: Changed
summary: "Project reports and apps have the look of the new dashboard"
---

## What changed

The View Kit takes its colours, type sizes and corners from the dashboard's component package. Coloured
bars at the left edge of the header, steps and callouts are gone: a state is a drawing and a word.
Sortable table headings show icons instead of arrow characters. A plain table wider than the report
scrolls in its own box.

A project app's own buttons look like those of the dashboard, 32 px high and 44 px on a phone. A widget
or header with a `status` and no word of its own says "OK", "Needs attention", "Problem", "For
information" or "Nothing to note", and a widget takes `status-label`, as the header does.

Reports and apps need no change: no element, attribute or token name of the kit was taken away or
renamed, and their own styles still win. A workspace stylesheet (`content/_kit/dodd-kit.css`) still applies.
