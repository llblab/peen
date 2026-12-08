# Changelog

## Unreleased

- Inspect bounded, detached component occurrences with authored and effective addresses, unresolved and resolved properties, optional opaque host fields, and normalized layout intent. This lets editors preserve source identity and flow without parsing Peen's static exports.
- Render supported mesh gradients and rounded regular polygons in SVG and raster previews. Public presentation helpers provide bounded gradient and mesh paint, polygon geometry, tight SVG path bounds and packaged icon glyphs without depending on Peen's CLI.

## 0.2.1

- Add a standalone draft of the Skill Execution Contract (SXC), with English and Russian cheatsheets and a README introduction. CLI commands and the library API are unchanged.

## 0.2.0

- Use the typed `@divlet/peen/core` entry point to read and edit PEN data in memory, resolve components, libraries and variables, and compute layer geometry with structured diagnostics. Legacy flat canvases still round-trip in their native shape.
- Render SVG, raster images, PDF and HTML directly to memory from the Node.js API. Inspect and read assets from a caller-supplied image reader without handing Peen a file path. The CLI and the existing programmatic entry point remain available in the same package.

## 0.1.1

- Inspect, render and list assets for a layer in a large design without expanding unrelated canvas branches. Full-page layout still has a bounded expansion budget.
- Apply text, visibility and other descendant overrides through nested component instances.
- Export background blur as CSS backdrop filters in HTML and preserve text color and typography. SVG and raster formats still warn when skipping the effect.

## 0.1.0

- The npm package is `@divlet/peen`; its terminal command is `peen`.
- Install `peen-bootstrap` from the repository to teach an agent to work with saved `.pen` files. The agent runs the standalone npm CLI through `npx`, without a global install. No MCP server, built-in model client, or GUI is required.
- Editable project banner and matching Peen render in `artifacts/`. GitHub Actions tests pull requests and publishes matching stable version tags to npm after CI passes.
- Bounded JSON inspection for pages, search and layer IDs, including ancestry, approximate layout bounds and basic component instances.
- Transactional document scripts in QuickJS/Wasm with no Node APIs. CLI edits write only to a new file.
- SVG, PNG, JPEG, WebP, raster PDF and approximate HTML export. The raster backend now requires sharp 0.35.6 or a compatible patch with updated native image libraries. Linux raster previews have an offline Liberation Sans fallback when Fontconfig is unconfigured.
- Lucide icons render as vector glyphs. `assets` lists and extracts local or embedded image files and standalone Lucide SVGs.
- Local and base64-embedded static SVG image fills composite into previews and exports. The renderer reports unsupported artwork by layer; asset extraction preserves the source bytes.
- Paged and legacy flat canvas handling, local component libraries, and preservation of legacy stroke fields on save.
- The bootstrap skill includes the scripting API and `.pen` node reference inline, with separate guides for design-to-code and a runnable offline example.
