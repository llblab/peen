# Peen project instructions

Canonical open work: BACKLOG.md

- Keep Peen independently executable. Do not add the Pencil runtime, bundled assets, service authentication, or proprietary fixtures as dependencies or package files. Use original small fixtures in CI; keep compatibility smoke inputs outside the package.
- Keep the PEN document and layout core platform-neutral. The Node library and CLI share this core; it never imports filesystem adapters, render backends, editor SDKs or plugin contracts.
- Keep the CLI agent-agnostic and usable directly from a terminal. `peen-bootstrap` teaches any skill-capable agent with shell access to run the CLI via `npx`. Do not require an agent-specific SDK, extension, UI, MCP server, or model client. Compact inspection is read-only; writes target explicit new paths. Selection comes from an ID in the saved design.
- Keep Node and filesystem objects out of QuickJS. The named bridge passes only JSON data. CLI edit scripts cannot use explicit file tools; verify supported document operations and rejection when changing this boundary.
- Retain legacy `.pen` disk representation for flat canvases; rendering adapters do not rewrite the stored shape. If supported behavior changes, update the bundled `skills/peen-bootstrap/` references and replay the example with `npm test`.
- Keep only `example.pen` and its Peen-rendered `example.png` in `artifacts/`; keep rendered project images out of `docs/`. Release archives are not source files.
- [README.md](README.md) is the human entrypoint. [docs/README.md](docs/README.md) records compatibility evidence. [CHANGELOG.md](CHANGELOG.md) records package changes.
