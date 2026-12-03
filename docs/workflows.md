# Coverage target and guide inventory

[User guide](../README.md) · [Single skill](../skills/peen-bootstrap/SKILL.md)

## Local operation coverage for 0.1.0

The target is useful parity for saved `.pen` files, not an MCP implementation or support for all remote services.

| MCP PEN workflow or operation | Peen status |
| --- | --- |
| Document overview, pages, node search, ID lookup | `pages`, `search`, `get` |
| `execute` tree edits, variables, component instances | `edit` with JS; subset of PEN behavior |
| Screenshot and export | `render`; local rendering caveats apply |
| `read_skill`, `get_style` | `skill`, `styles`; original materials |
| Import libraries | `edit --library`; dedicated discovery and management still missing |
| Asset discovery and export | `assets` lists image fills and Lucide icons and extracts supported originals |
| Asset write/edit | No standalone command; use existing project tooling and update design references with `edit` |
| Live editor state and `Selection` | Saved file + layer ID instead; no live selection |
| Browser import/CDP, image generation, cloud comments | Not implemented; need independently specified capabilities or an external service |

## One skill: which donor guide topics to adapt

The donor bundle groups many Markdown references under one skill. This inventory records topic names only; do not copy its text, examples, assets, or internal runtime.

| Donor topics | Proposed first-party home |
| --- | --- |
| `code-website`, `guide/code`, `guide/tailwind`, `guide/make-website-responsive` | [Design-to-code](../skills/peen-bootstrap/guide/design-to-code.md); deepen responsive and verification examples |
| `guide/landing-page`, `guide/web-app`, `guide/mobile-app` | [Landing-page example](../skills/peen-bootstrap/guide/landing-page.md); add viewport and state examples where distinct |
| `guide/design-system`, `guide/components`, `guide/table`, `guide/charts` | Component and token guide, with bounded fixtures for tables and charts |
| `guide/slides`, `guide/add-stacked-animations`, `whiteboard`, `guide/whiteboard-example`, `sitemap` | Assess static multi-frame, canvas and spatial workflows; do not promise animation export |
| `pr-review`, `competitive-research`, `recruiting-profiles`, `travel-plan` | Generic work outside the `.pen` skill unless a concrete design-artifact workflow earns a reference |
| `execute`, `pen-schema`, `generate`, `scripts-and-shaders` | [Scripting API](../skills/peen-bootstrap/SKILL.md#the-execute-api) and [schema](../skills/peen-bootstrap/SKILL.md#pen-node-reference); document unsupported service and shader features rather than advertising them |
