# Open work

Goal: `peen` is a standalone local CLI for working with saved `.pen` files from an existing agent. One installable `peen-bootstrap` skill is the entrypoint. No UI, MCP server, built-in model loop, PEN account or live selection is required.

## 0.1.0 release gate

- **First npm publication (maintainer)** — Manually publish `@divlet/peen@0.1.0` from the scoped package commit using an npm account with publish access to `@divlet`. Verify `npm view @divlet/peen@0.1.0 version` and render the banner from the published package via both README paths. Configure [trusted publishing](docs/README.md#publishing-from-github-actions) for subsequent versions.

## After 0.1.0 (not release gates)

- **Local tool parity** — Extend the [coverage map](docs/workflows.md) to individual operations. Add dedicated CLI commands for variable inspection, library discovery/management, asset writes, and batch inspection/export; deepen style parameter support. Test with original fixtures. Cloud comments, live editor selection, and PEN account services remain outside local parity.
- **Reference guides** — Use the [guide inventory](docs/workflows.md) to add first-party component/token and responsive examples only when they earn a distinct local workflow. Replay each guide shipped.
- **Wider format fidelity** — Prioritize nested instances, variants and non-Lucide icon sets based on user fixtures. Do not promise pixel parity without a reference render.
