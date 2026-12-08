# Open work

Goal: Peen is a standalone library and CLI for native PEN documents. The CLI works on saved files and remains usable by any agent through the `peen-bootstrap` skill. Neither entry point requires a PEN account or live editor.

## Next release gate

- **Publish 0.2.0 (maintainer)** — Land the candidate on `main` and push `v0.2.0` using the [existing GitHub Actions release workflow](docs/README.md#publishing-from-github-actions). Confirm the GitHub Release and verify the npm package's `gitHead` against the tagged commit.

## Other open work

- **Local tool parity** — Extend the [coverage map](docs/workflows.md) to individual operations. Add dedicated CLI commands for variable inspection, library discovery/management, asset writes, and batch inspection/export; deepen style parameter support. Test with original fixtures. Cloud comments, live editor selection, and PEN account services remain outside local parity.
- **Reference guides** — Use the [guide inventory](docs/workflows.md) to add first-party component/token and responsive examples only when they earn a distinct local workflow. Replay each guide shipped.
- **Backdrop blur in image exports** — SVG and raster exports still skip it. Use a fixture with a translucent rounded panel over a sharp background edge to verify that the backdrop blurs inside the panel while text and pixels outside stay sharp.
- **Wider format fidelity** — Prioritize complex variants, mesh gradients and non-Lucide icon sets based on user fixtures. Do not promise pixel parity without a reference render.
