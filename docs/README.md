# Working with saved PEN designs

[Getting started](../README.md) covers installation for an agent or a terminal. For a hands-on example, [build a landing page](../skills/peen-bootstrap/guide/landing-page.md) or [implement a screen from a handoff](../skills/peen-bootstrap/guide/design-to-code.md).

## From a file to a frame

Start with `peen pages FILE` if you don’t know which page you need. Use `search` to find a layer by name, then `get --id` to inspect it. If the designer gave you a layer ID, go straight to `get`. Use `--depth 0` for just that layer, or `--instances` to inspect the rendered children of a basic component instance. For large results, `pages` and `search` return a `nextOffset` you can pass back as `--offset`.

**Render a reference.** `render` writes a page or layer to a new file. PNG, JPEG and WebP are raster images; SVG retains text, and PDF contains a raster image. HTML/CSS and Tailwind exports approximate the layout at a fixed size. Use your app’s components for production code.

**Take an asset into your project.** `peen assets FILE --id ID` lists image fills and Lucide icons. Add `--out DIR` to extract them to a new directory, or select one with `--key KEY`. Extraction copies the original image bytes; an SVG can be extractable even if Peen cannot render it. For a vector layer or a painted icon, use `render --id ID --out layer.svg`.

**Edit a copy.** `edit` runs a synchronous script in QuickJS/Wasm with no Node or filesystem APIs. A failed script writes no design file. Keep the copy beside the original if it uses relative asset paths. The [scripting API](../skills/peen-bootstrap/SKILL.md#the-execute-api) and [.pen node reference](../skills/peen-bootstrap/SKILL.md#pen-node-reference) cover the operations and fields.

## When a preview differs from PEN

- **Document and components.** Peen reads paged designs and legacy flat canvases and preserves the flat shape on save. Basic instances and direct overrides work; nested overrides and variants may differ. There is no connection to the live editor, unsaved selection, cloud comments or image generation.
- **Text and icons.** Use the design’s fonts when comparing text layout. On bare Linux, Peen falls back to bundled [Liberation Sans Regular](https://github.com/liberationfonts/liberation-fonts) ([license](../src/fonts/OFL.txt)); existing Fontconfig settings take precedence. Lucide icons render as vectors. Other icon sets use placeholders.
- **Images.** Keep local files beside the design; remote images are not fetched. Raster and supported base64 images can render offline. SVG fills are parsed and rebuilt from static artwork, including paths, text, gradients, clips and checked local references. Scripts, stylesheets, external resources, embedded images, masks, filters and animation are not supported. A render warning identifies the layer and reason. SVG fills are limited to 1 MiB, 4,096 elements, bounded reference expansion and 4,096 px per dimension. Extraction does not sanitize the original SVG.

See the [operation coverage map](workflows.md) for unsupported workflows and the guide inventory.

## What has been checked

The test suite uses original fixtures for paged and flat designs, layer queries, component IDs, edits, rollback and rendering. Earlier tests round-tripped four local 2.8-format library canvases to structurally equal JSON and exported frames at the expected dimensions. A separate fontless Debian run verified readable glyphs on Node.js 22. These checks do not establish pixel parity with PEN.

## Publishing from GitHub Actions

Pull requests and pushes to `main` run the test suite. To publish, the maintainer pushes a stable version tag such as `v0.1.0` on the intended release commit. The tag must match `package.json`. After CI passes on Node.js 22 and 24, `publish.yml` publishes to the public npm registry with provenance. No release archive is kept in the repository.

Configure the GitHub environment `npm` and an [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) for `llblab/peen`, workflow `publish.yml`, environment `npm`, with direct publish permission. Restrict release tags and environment approvals to maintainers. If npm requires the package to exist before trust can be configured, use a short-lived granular **environment secret** `NPM_BOOTSTRAP_TOKEN` authorized to create the public package and bypass publishing 2FA for the first release only. Then configure trust, delete the secret and revoke the token. Verify the published version with `npm view peen version`.
