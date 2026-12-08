# Working with saved PEN designs

[Getting started](../README.md) covers installation. To work with documents in an application, see the [programmatic API](api.md). The [Skill Execution Contract draft](sxc.md) describes the portable skill-and-CLI pattern. For a hands-on example, [build a landing page](../skills/peen-bootstrap/guide/landing-page.md) or [implement a screen from a handoff](../skills/peen-bootstrap/guide/design-to-code.md).

## From a file to a frame

Start with `peen pages FILE` if you don’t know which page you need. Use `search` to find a layer by name, then `get --id` to inspect it. If the designer gave you a layer ID, go straight to `get`. Use `--depth 0` for just that layer, or `--instances` to inspect rendered children of component instances. For large results, `pages` and `search` return a `nextOffset` you can pass back as `--offset`.

**Render a reference.** `render` writes a page or layer to a new file. Use a frame ID if the full page exceeds the expanded layout limit; targeted commands lay out only the containing canvas branch and keep page-space bounds. PNG, JPEG and WebP are raster images; SVG retains text, and PDF contains a raster image. HTML/CSS and Tailwind exports approximate the layout at a fixed size. HTML uses a CSS backdrop filter for background blur; SVG and raster exports warn and skip it. Use your app’s components for production code.

**Take an asset into your project.** `peen assets FILE --id ID` lists image fills and Lucide icons. Add `--out DIR` to extract them to a new directory, or select one with `--key KEY`. Extraction copies the original image bytes; an SVG can be extractable even if Peen cannot render it. For a vector layer or a painted icon, use `render --id ID --out layer.svg`.

**Edit a copy.** `edit` runs a synchronous script in QuickJS/Wasm with no Node or filesystem APIs. A failed script writes no design file. Keep the copy beside the original if it uses relative asset paths. The [scripting API](../skills/peen-bootstrap/SKILL.md#the-execute-api) and [.pen node reference](../skills/peen-bootstrap/SKILL.md#pen-node-reference) cover the operations and fields.

## When a preview differs from PEN

- **Document and components.** Peen reads paged designs and legacy flat canvases and preserves the flat shape on save. Instances support direct overrides and descendant paths through nested instances; complex variants may differ. There is no connection to the live editor, unsaved selection, cloud comments or image generation.
- **Text and icons.** Use the design’s fonts when comparing text layout. On bare Linux, Peen falls back to bundled [Liberation Sans Regular](https://github.com/liberationfonts/liberation-fonts) ([license](../src/fonts/OFL.txt)); existing Fontconfig settings take precedence. Lucide icons render as vectors. Other icon sets use placeholders.
- **Images.** Keep local files beside the design; remote images are not fetched. Raster and supported base64 images can render offline. SVG fills are parsed and rebuilt from static artwork, including paths, text, gradients, clips and checked local references. Scripts, stylesheets, external resources, embedded images, masks, filters and animation are not supported. A render warning identifies the layer and reason. SVG fills are limited to 1 MiB, 4,096 elements, bounded reference expansion and 4,096 px per dimension. Extraction does not sanitize the original SVG.

See the [operation coverage map](workflows.md) for unsupported workflows and the guide inventory.

## What has been checked

The test suite uses original fixtures for paged and flat designs, layer queries, component IDs, edits, rollback and rendering. It also installs the packed npm package in a separate consumer project, checks its TypeScript API, and runs its core without Node imports or globals. Earlier tests round-tripped four local 2.8-format library canvases to structurally equal JSON and exported frames at the expected dimensions. A separate fontless Debian run verified readable glyphs on Node.js 22. These checks do not establish pixel parity with PEN.

## Publishing from GitHub Actions

In GitHub, create an environment named `npm` and restrict release tags and any required approvals to maintainers. In [npm Trusted Publishers](https://docs.npmjs.com/trusted-publishers/) for `@divlet/peen`, select GitHub Actions and enter owner `llblab`, repository `peen`, workflow filename `publish.yml`, and environment `npm`. Allow direct `npm publish`; no npm token secret is needed.

Pull requests and pushes to `main` test on Node.js 22 and 24. To release, push a stable tag on the intended commit on `main`. Its version must match `package.json`, `package-lock.json` and a nonempty section in `CHANGELOG.md`. After tests pass, `publish.yml` publishes to npm with provenance, verifies that the exact public package belongs to the tagged commit, then creates the GitHub Release from that changelog section. If a prior run already published the same package and commit, it is reused. A version from a different commit stops the workflow.

Check the tag's Actions run and GitHub Release, then confirm the public package with `npm view @divlet/peen@<version> version gitHead`.
