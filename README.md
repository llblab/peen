# peen

Peen is a library and CLI for PEN designs. Inspect layers, resolve component instances, edit documents, or render previews without opening PEN.

![Peen: the CLI for .pen files. An exploded layer diagram sits beside the command for inspecting the banner itself.](artifacts/example.png)

[Open the editable banner](artifacts/example.pen) · Frame ID: `banner`

## Give the skill to your agent

Any agent that can load a `SKILL.md` and run shell commands can use [peen-bootstrap](skills/peen-bootstrap/SKILL.md). Install it with:

```sh
npx skills add llblab/peen --skill peen-bootstrap --global
```

If your agent isn’t listed by the installer, add the `skills/peen-bootstrap/` directory using its usual skill loader. The skill teaches it to run `npx --yes @divlet/peen` in a terminal with Node.js 22+ and npm. For example:

> Find the Peen banner in `example.pen`. Render it as a PNG and tell me which layer holds the command shown at the bottom. Leave the design unchanged.

No global CLI install, agent extension, or PEN account is needed. The first run needs registry access if npm hasn’t cached the package.

## Use the CLI yourself

With Node.js 22+ and npm, install the CLI directly:

```sh
npm install -g @divlet/peen
```

Save the [banner source](artifacts/example.pen) as `example.pen` in a writable directory, then try:

```sh
peen search example.pen --name 'Peen banner' --type frame --limit 1
peen get example.pen --id banner --depth 0
peen render example.pen --id banner --out banner-preview.png
```

`search` returns the layer ID and its path; `get` shows the saved properties alongside the calculated bounds. If you prefer a one-off run, use `npx --yes @divlet/peen` in place of `peen`. Run `peen --help` for the full command list.

The CLI reads saved files, not a live editor. Use a frame ID for large canvases that exceed the full-page layout limit. Previews can differ from PEN, especially with missing fonts or complex effects. Check the render warnings before using a preview as a reference. Edits require a new output path.

## Use Peen as a library

Install `@divlet/peen` in your application. Import `@divlet/peen/core` for platform-neutral document editing and layout, or `@divlet/peen` for Node.js rendering, assets and file adapters. Both entry points include TypeScript declarations.

Start with the [programmatic API and examples](docs/api.md).

## Skill Execution Contract (SXC)

Peen uses the pattern described by the proposed [Skill Execution Contract](docs/sxc.md): `peen-bootstrap` teaches the workflow, and the same CLI runs with or without the skill.

![SXC cheatsheet: SKILL.md and a standalone CLI, the operating lifecycle, and a self-sufficiency test](docs/sxc-cheatsheet-en.png)

[Русская шпаргалка (PNG)](docs/sxc-cheatsheet-ru.png)

[Formats and compatibility](docs/README.md) · [Implement a screen from a design](skills/peen-bootstrap/guide/design-to-code.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

For contributors: run `npm ci` and `npm test` from a checkout. `AGENTS.md` covers project conventions; `BACKLOG.md` lists open work.
