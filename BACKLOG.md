# Open work

Goal: Peen is a standalone library and CLI for native PEN documents. The CLI works on saved files and remains usable by any agent through the `peen-bootstrap` skill. Neither entry point requires a PEN account or live editor.

- **npm registry propagation** — Give the [tag workflow](docs/README.md#publishing-from-github-actions) a longer, bounded registry visibility check. Verify delayed indexing can finish without a second publication, and that a mismatched `gitHead` still stops the release.
- **Local tool parity** — Extend the [coverage map](docs/workflows.md) to individual operations. Add dedicated CLI commands for variable inspection, library discovery/management, asset writes, and batch inspection/export; deepen style parameter support. Test with original fixtures. Cloud comments, live editor selection, and PEN account services remain outside local parity.
- **Reference guides** — Use the [guide inventory](docs/workflows.md) to add first-party component/token and responsive examples only when they earn a distinct local workflow. Replay each guide shipped.
- **Backdrop blur in image exports** — SVG and raster exports still skip it. Use a fixture with a translucent rounded panel over a sharp background edge to verify that the backdrop blurs inside the panel while text and pixels outside stay sharp.
- **PEN import API** — Expose bounded occurrence provenance and structured override failures to independent editors. Preserve authored and effective addresses across replacement; expose resolved fields without coercing opaque host extension data. Reuse the existing layout resolver and expose only normalized intent unavailable in its public node fields.
- **Wider format fidelity** — Prioritize complex variants, meshes outside the bounded grid and normal-blend profile, and non-Lucide icon sets based on user fixtures. Do not promise pixel parity without a reference render.
