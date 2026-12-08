# Programmatic PEN API

Install with `npm install @divlet/peen`. The two ESM entry points ship in the same npm package with TypeScript declarations. Neither requires a CLI subprocess, a PEN account or a live editor.

- **`@divlet/peen/core`** is for document operations and layout. Its code uses standard JavaScript, including `structuredClone`, with no filesystem, native image library or Node-only imports. Use this entry point in a browser bundle or another JavaScript runtime.
- **`@divlet/peen`** also provides Node.js 22+ adapters for file sessions, assets, rendering and QuickJS editing. The root re-exports the entire core. It does not load the CLI unless you call its legacy `main()` export.

## Read and edit from memory

```js
import {
  parseDocument, resolvePath, updateNode, layoutFor, findLayoutNode, serializeDocument,
} from "@divlet/peen/core";

const doc = parseDocument({
  version: "2.26",
  children: [{
    type: "page", id: "page", children: [{
      type: "frame", id: "card", x: 20, y: 30, width: 240, height: 96, fill: "#7159EA",
    }],
  }],
});

console.log(resolvePath(doc, "card").parent?.id); // "page"
updateNode(doc, "card", { width: 320 });
const [page] = layoutFor(doc, "card").pages;
console.log(findLayoutNode(page.root, "card")?.bounds); // { x: 20, y: 30, width: 320, height: 96 }
const penText = serializeDocument(doc); // hand the text back to the host application
```

- **Read or create.** `parseDocument(jsonTextOrObject)` clones object input and checks document structure. `createDocument()` starts with one empty page.
- **Read the saved shape.** `documentData(doc)` returns a detached PEN object. `serializeDocument(doc)` writes the same shape as JSON text. Legacy flat canvases get a synthetic page in memory and go back to flat canvas form on output. Native fields, including fields Peen doesn't interpret, remain available on `doc` and its nodes. Keys prefixed by `__` are reserved and not written. These APIs preserve the document shape, not the original JSON whitespace. Missing IDs and the default version may be filled in during parsing.
- **Traverse and edit.** Read the hierarchy via `doc.children` and each node's `children`. `lookup(doc, id)` returns a node or `null`; `resolvePath(doc, id)` also gives the parent and sibling index. `insertNode`, `updateNode`, `replaceNode`, `copyNode`, `moveNode` and `deleteNode` edit in place. Insert and structural replacement allocate fresh IDs. For an instance descendant replacement, the return value is the supplied ID or the existing ID if none was supplied; A replacement cannot reuse another layer’s ID in the same instance scope. Peen rejects instance edits that would redirect existing overrides. Write advanced or unknown PEN fields directly to the document object when needed. These are host-side operations, not a transaction or a complete schema validator.
- **Components and variants.** Read `reusable` and `type: "variants"` for definitions and `type: "ref"` for instances. `resolveRefTarget(doc, refNode)` selects the source component or variant. `expandNode(doc, node)` returns a detached node with that instance's overrides applied; nested refs can remain. `resolvePath(doc, "instanceId/childId")` addresses an instance descendant. Use layout for recursive expansion and computed values.
- **Variables and styles.** Read `doc.variables`, `doc.themes`, and the saved paints, strokes, typography and effects on each node. `variableValue(doc, name, theme)` resolves one token by its unprefixed name; `resolveVariables(doc, node, theme, missingSet)` substitutes variables in a subtree. `setVariables(doc, definitions)` updates declarations. `listStyles()` and `getStyle(name, params)` expose Peen's bundled design presets separately from saved PEN values.
- **Resources and libraries.** `resourceReferences(doc)` lists saved library imports, image and shader fills, icons and scripts in the main document and its descendant overrides, including disabled nodes. It does not read or resolve the addresses. Supply library JSON with `attachLibrary(doc, alias, textOrObject)`; it returns the component IDs and variable names available under `alias:name` and does not change `doc.imports`. Use the same alias as the saved ref (for example `brand:logo`). Imported definitions are read-only when using the edit helpers.

## Resolve layers for translation or inspection

`resolveOccurrences(doc, { pages, opaqueFields, onDiagnostic })` returns one detached occurrence tree per selected page in source order, including disabled layers. It shares component lookup, descendant overrides and variable resolution with the layout engine without replacing the authored flow with absolute coordinates.

- `address` is the effective instance-qualified address. `authoredAddress` retains the addressed ID before a replacement: replacing `instance/label` with `badge` gives address `instance/badge` and authored address `instance/label`. `sourceId` names the contributing layer (the selected definition for an instance root), `instanceId` names the ref at an instance root, and `replacement` identifies an occurrence replaced by an override.
- `authored` contains the effective authored properties before resolution; `node` contains the resolved properties, using the same normalized stroke and icon fields as layout. Children are separate occurrence objects. List opaque host extension keys in `opaqueFields` to copy those own properties without variable substitution. Changes to the result do not change the document.
- `layout` gives flow, absolute placement, parsed width and height strategy, padding, gap and alignment. Use `layoutDocument` or `layoutFor` separately for measured bounds. The occurrence view does not prescribe CSS or any host document model.
- Occurrence reads fail with `unresolved-component`, `cyclic-component`, `invalid-override` or `layout-limit` rather than producing a partial hierarchy for a translator. A descendant override cannot target the instance root, reuse a sibling's authored ID or overlap a replacement. Unlike legacy edit resolution, this strict view does not follow IDs introduced by preceding overrides. Invalid or unsupported layout fields use the same warning callback as layout. The view bounds expansion, component and override lookups, and serialized data work in addition to the size of the original document.

## Computed geometry and diagnostics

`layoutDocument(doc)` lays out all pages. `layoutFor(doc, pageOrLayerId)` limits the layout to the containing canvas branch, preserving page coordinates. Use `layoutEntries(page.root)` or `findLayoutNode(page.root, id)` to find computed nodes, including qualified IDs for instance descendants. An unplaced or disabled layer can exist in the native tree without a corresponding layout node. The positioned tree has local `x`/`y`, page-space `bounds`, text metrics and a `parent` back-reference. Select the properties you need before serializing it.

Pass `{ onDiagnostic(d) { … } }` to layout and render calls to receive objects with `code`, `severity`, `message`, and a `nodeId` or `property` where available. For example, `unresolved-variable`, `cyclic-component` and `unsupported-layout-property` let you distinguish layout issues without parsing messages. Layout diagnostics use qualified instance paths; renderer diagnostics identify the layer ID. Malformed JSON throws a `SyntaxError` with `code: "invalid-json"`; structural errors, path lookup failures, rejected edit operations and layout limits throw `PenError` with a machine-readable `code`. Node I/O and raster backend failures may also raise their native errors.

Computed values reflect [Peen's compatibility limits](README.md#when-a-preview-differs-from-pen). Diagnostics are not a full PEN schema or feature audit. Unsupported fields may be retained without changing the layout or emitting a warning.

## Render individual geometry and paints

- `renderGradientPaint(paint)` returns a normalized SVG image for a resolved linear or radial gradient with ordered stops. It returns `null` for a disabled paint and throws `unsupported-gradient` for paint outside its bounded profile.
- `pathViewBox(geometry, viewBox?)` from `@divlet/peen` preserves an explicit numeric view box or computes tight path bounds, including curve extrema. Unsupported implicit bounds throw `unsupported-path`.
- `resolveIcon(node)` from `@divlet/peen` returns a packaged icon's SVG body and view size before layer ink or transform are applied. `iconLicense()` returns the accompanying notice for hosts embedding that glyph.
- `polygonPath(width, height, count, radius)` from `@divlet/peen/core` returns the SVG path in layer coordinates, using the same circular corner geometry as Peen's renderer. Call it with resolved numeric fields; an unsupported shape throws `PenError` with code `unsupported-polygon`.
- `renderMeshPaint(paint, { budget })` from `@divlet/peen` samples a resolved PEN mesh into a normalized RGBA PNG. It returns `{ bytes, width, height }`, or `null` for a disabled paint. Create one `meshWorkBudget()` per batch of layers to share the pixel, triangle and sampling limits. Unsupported grids, edge controls, colors or blending throw `unsupported-mesh`; exhausted budget throws `mesh-limit`. The library does not choose the host's layer shape, CSS, image URL or asset naming. Peen's SVG and raster exporters use the same image, clipped to the layer shape; unsupported meshes still receive a diagnostic and first-color fallback there.

The supported mesh profile covers 2–8 rows and columns, fixed boundary points, bounded handles, hexadecimal vertex colors and normal compositing. These rules and the rounded polygon geometry are not a claim of pixel parity with Pencil.

## Render and read assets without files in Node.js

```js
import { assetInventory, Session } from "@divlet/peen";

// penText is the PEN text above. Supply any libraries and image bytes separately.
const images = new Map(); // address -> Uint8Array
const session = Session.from(penText, {
  readAsset: (address) => images.get(address),
  // libraries: { brand: brandPenText },
});
const { outputs: [preview], warnings } = await session.renderNodes(["card"], "png", { scale: 1 });
console.log(preview.data.byteLength, [...warnings]);

for (const asset of assetInventory(session, "card")) {
  if (asset.read) console.log(asset.source, asset.read().byteLength);
}
```

- **Formats.** `renderNodes(ids, format, options)` returns separate SVG, PNG, JPEG or WebP outputs per target, or one PDF or HTML output for the batch. SVG and HTML data are strings; raster and PDF data are bytes. `scale` applies to raster formats and PDF; use `svgFor(target, { scale })` for explicitly scaled SVG. `onDiagnostic` observes supported warnings; the result also contains the legacy warning strings. HTML/CSS and HTML/Tailwind exports approximate PEN layout.
- **Memory resources.** `Session.from` never looks up an omitted library or image in the current directory. Embedded images are handled by Peen. For other image fills, a synchronous `readAsset` hook receives the saved address with an initial `./` removed and returns bytes or `undefined`. Only Peen's supported image formats and size limits apply; remote URLs are not fetched. Treat addresses as untrusted input if your reader performs I/O. Nested library imports and rebasing library-relative asset paths are not handled automatically. `assetInventory` reports used images and icons in the computed layout; `read()` returns original bytes, not sanitized markup. Use render output for display.
- **Edits and caching.** After changing `session.doc` directly or with a core helper, call `session.invalidate()` before using cached layout methods. To run the bundled [PEN edit script API](../skills/peen-bootstrap/SKILL.md#the-execute-api), call `createRunner(session)` and pass `{ input: script }`. It applies document edits transactionally and invalidates the session itself. File tools are disabled by default; do not enable them for untrusted scripts.
- **File workflows.** If the host wants Peen to read from disk, `Session.open({ inPath })` retains the established relative-file behavior. `save()` and `exportNodes()` are explicit filesystem adapters. Existing imports such as `Session`, `renderPageSvg`, `createRunner`, `readSkill` and `main` still work from the package root.
