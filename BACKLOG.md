# Open work

Goal: `peen` is a standalone local CLI for working with saved `.pen` files from an existing agent. One installable `peen-bootstrap` skill is the entrypoint. No UI, MCP server, built-in model loop, PEN account or live selection is required.

## Next release gate

- **First trusted publication (maintainer)** — Configure [the npm trusted publisher and GitHub environment](docs/README.md#publishing-from-github-actions), then push the stable tag. Confirm that the tag run publishes the exact package to npm and creates the GitHub Release.

## Other open work

- **Local tool parity** — Extend the [coverage map](docs/workflows.md) to individual operations. Add dedicated CLI commands for variable inspection, library discovery/management, asset writes, and batch inspection/export; deepen style parameter support. Test with original fixtures. Cloud comments, live editor selection, and PEN account services remain outside local parity.
- **Reference guides** — Use the [guide inventory](docs/workflows.md) to add first-party component/token and responsive examples only when they earn a distinct local workflow. Replay each guide shipped.
- **Backdrop blur in image exports** — SVG and raster exports still skip it. Use a fixture with a translucent rounded panel over a sharp background edge to verify that the backdrop blurs inside the panel while text and pixels outside stay sharp.
- **Wider format fidelity** — Prioritize complex variants, mesh gradients and non-Lucide icon sets based on user fixtures. Do not promise pixel parity without a reference render.
