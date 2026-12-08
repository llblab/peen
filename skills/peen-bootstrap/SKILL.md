---
name: peen-bootstrap
description: Inspect, render, and edit a saved local .pen design with the peen CLI. Use when asked to implement a screen from a .pen file, inspect a layer by ID, compare a design with frontend code, or revise a .pen file. Does not require PEN, MCP, a model key, or a live editor selection.
license: MIT
compatibility: Requires terminal access, Node.js 22+ and npm with npx.
---

# Work with local `.pen` designs

Run the CLI directly with `npx --yes @divlet/peen` from the project or scratch directory. If needed, check it with `npx --yes @divlet/peen --version`. `npx` fetches the package from npm if it is not cached; no global CLI install or project dependency is needed. If npm cannot resolve the package, report the error rather than dumping the entire `.pen` JSON into context.

## Analyze only what you need

1. Use the saved file the user named. If they provided a layer ID from PEN, start with `npx --yes @divlet/peen get design.pen --id <id> --depth 0`. `peen` cannot see current selection or unsaved edits in PEN.
2. Otherwise, start with `npx --yes @divlet/peen pages design.pen`, then `npx --yes @divlet/peen search design.pen --page <page-id> --name Checkout --type frame --limit 10`. Add `--offset` from `nextOffset` to page through results. If multiple layers plausibly match, use page, ancestor and bounds information or ask which one.
3. Inspect the chosen layer with `npx --yes @divlet/peen get design.pen --id <id> --depth 2 --limit 30`. `props` holds a bounded projection of authored properties; `bounds` shows approximate page-space position and size. Reread individual child IDs when nodes were omitted. Use `--instances` to inspect rendered component children, including nested overrides. When the whole page exceeds the expanded layout limit, pass a frame ID instead; Peen skips unrelated branches.
4. Run `npx --yes @divlet/peen render design.pen --id <id> --out frame.png` and inspect the image. The command returns the file path and warnings. Use a fresh output path. For visual parity, prefer a designer-provided reference image when unsupported effects, icons, fonts or complex instances affect the result.

For implementation assets, run `npx --yes @divlet/peen assets design.pen --id <frame-id>` to list image and icon references. Add `--out <new-folder>` to extract them, or `--key <key>` to pick one. Use `npx --yes @divlet/peen render design.pen --id <vector-id> --out layer.svg` for a styled vector layer. Remote files are not fetched. If a fill is missing from a preview, check the render warning and its entry in `npx --yes @divlet/peen assets`: even an extractable original can be unrenderable (e.g. an SVG with external resources).

For transferring the design into an existing project, use [guide/design-to-code.md](guide/design-to-code.md). The app’s components, tokens and interaction rules are the implementation source of truth; the layout and visual evidence come from the design.

## Edit only on request

Use `npx --yes @divlet/peen edit design.pen --script changes.js --out revised.pen`. See [The execute API](#the-execute-api) for scripting and [.pen node reference](#pen-node-reference) for document fields. The source file is not changed and an existing output is never overwritten. Save in the input folder to keep relative assets available, or move the assets alongside the new file. Verify the resulting file with a fresh `get` and `render`.

For a runnable, offline example that creates a design from scratch, see [guide/landing-page.md](guide/landing-page.md). Bundled references are also available with `npx --yes @divlet/peen skill <relative-path>`.

## The execute API

`npx --yes @divlet/peen edit [source.pen] --script changes.js --out new.pen` runs one synchronous JavaScript snippet in QuickJS/Wasm without Node APIs. `--script -` reads stdin. Fix a failing script and rerun the command; there is no persistent CLI session. Failure does not create a design file. The JSON response includes printed text, warnings, and the name/ID pairs of the nodes created.
- Treat warnings as evidence to check, especially for missing text fills and unsupported rendering features. Use `ctx.problems` to find overflow.

### Functions

```ts
// mutations
Insert(parent: string, node: Node): string        // appends, returns the new id
Copy(path: string, parent: string, patch?: Node): string
Update(path: string, patch: Partial<Node>): void
Replace(path: string, patch: Node): string
Move(path: string, parent?: string, index?: number): void
Delete(path: string): void
SetVariables(vars: Record<string, {type, value}>, replace?: boolean): void

// reading
Pages(): { id, name, isActive }[]
Selection(): { id, type, name }[]
Get(path: string, options?: GetOptions): Node
Get(path: string, visit: Visit<T>, options?: GetOptions): T[]
Get(visit: Visit<T>, options?: GetOptions): T[]
GetVariables(): { variables, themes }
FindEmptySpace(nodeId: string, { width, height, direction?, padding? }): { x, y, parentId }
Print(...values): void

const document // root; children are pages
```

`parent` accepts a node id or `"document"` (pages only). `path` also accepts
instance paths: `"instanceId/childId"`.

### Insert

Appends one node. Returns its id.

```js
p = Pages()[0].id
card = Insert(p, { type: "frame", name: "Pricing Card", width: 320,
  height: "fit_content", fill: "#FFFFFF", cornerRadius: 16, padding: 24,
  gap: 12, layout: "vertical" })
Insert(card, { type: "text", name: "Price", content: "29 USD", fontSize: 40, fill: "#111111" })
```

Never set `id`: it is generated. `Insert` inside a component instance fails; edit
the component instead.

### Copy

Copies a node and returns the new id. Copying a component (`reusable: true`)
creates a connected instance (`ref`) instead of a detached tree.

```js
v2 = Copy(card, p, { name: "Pricing Card v2" })
// For a reusable component, use the actual label id for a descendant override.
Copy(card, p, { width: 400, descendants: { [labelId]: { content: "New text" } } })
```

### Update

Merges properties into an existing node. Cannot change `id`, `type`, `ref` or
`children`.

```js
Update(card, { fill: "$surface", gap: 20 })
Update("instanceId/childId", { content: "Updated" })   // writes a descendant override
```

### Replace

Swaps a node for a new one, keeping its position in the parent. Returns the replacement's id.
For an instance descendant, this is the supplied `id` or the existing descendant id if none was supplied. A replacement cannot reuse another layer's id in the same instance scope. Peen rejects instance edits that would redirect existing overrides.
All properties, including `x`/`y`, come from the new node.

### Move

Changes the parent and/or the index among siblings. Nodes keep their `x`/`y`.

```js
const spot = FindEmptySpace(p, { width: 400, height: 300, padding: 80 })
Move(card, spot.parentId)
Update(card, { x: spot.x, y: spot.y })
```

### Delete

Removes a node. Deleting the last page leaves an empty `Page 1`. Inside a
component instance a delete becomes `{ enabled: false }` on the override.

### Get

Reads the document. It reflects changes made earlier in the same call.

```js
Print(Get(card, { depth: 2 }))                 // pure schema data, round-trips into Insert
Get(p, (n, c) => Print(n.id, n.name, c.bounds.width))       // visit a subtree
Get(n => n.reusable && Print(n.id, n.name))                 // visit the whole document
Get(p, n => n.type === "text" && n.fontSize < 12 && Update(n.id, { fontSize: 12 }))
```

`GetOptions`: `{ depth?: number, resolveVariables?: boolean, resolveInstances?: boolean }`.
`depth: 0` returns the node alone; deeper children are elided as `"..."`.

`Visit<T> = (node, ctx) => T | undefined`. Returning `undefined` collects nothing;
any other value (including `false`) is collected.

`ctx`: `{ node, page, parentCtx, depth, index, bounds, problems, skipChildren() }`.

- The traversal starts at `depth: 0`. A visitor skips the contents of a `ref` by default; use `resolveInstances: true` for inspection. For edits, use a known `instanceId/childId` path.
- `bounds` is `{ x, y, width, height }` in page coordinates.
- `problems` is `"partially clipped"` or `"fully clipped"` when the node sticks out
  of its parent.

`Get(visitor)` visits all pages; `Get(id)` returns just the addressed subtree. A visitor's return value crosses a JSON bridge; use JSON-compatible data.

### Variables

```js
SetVariables({
  accent: { type: "color", value: "#7C5CFF" },
  "space-md": { type: "number", value: 16 },
  bg: { type: "color", value: [
    { value: "#FFFFFF", theme: { mode: "light" } },
    { value: "#0B0B12", theme: { mode: "dark" } },
  ] },
})
Print(GetVariables())
```

Reference a variable with `"$name"`. Names must not start with `$`.

### Output

After a successful edit, use `npx --yes @divlet/peen render new.pen --id <id> --out preview.png` or another supported file extension. A page ID exports the whole page. Snippet `TakeScreenshot()` does not deliver images through `npx --yes @divlet/peen edit`; use the separate render command.

### FindEmptySpace

```js
const spot = FindEmptySpace(pageId, { width: 1440, height: 1024, direction: "right", padding: 80 })
```

Pages search to the side of their content; a node searches next to itself. Returns
`{ x, y, parentId }`. Use it instead of guessing coordinates for new top-level screens.

### Assets

`npx --yes @divlet/peen edit` does not expose `ReadAsset`, `WriteAsset`, `EditAsset`, or `Export()` to scripts. Manage project assets separately and use `npx --yes @divlet/peen render` for exports.

### Errors, warnings, limits

- Unknown properties are warnings; unsupported values (percentages, `margin`,
  `alignItems: "baseline"`) are errors.
- Keep at least one reusable variant in a `variants` node so its instances can resolve.
- `Generate` is unavailable: peen has no image service.
- The snippet times out after 15 seconds.

### Layout rules that bite

- `fill_container` in a `fit_content` parent collapses to 0. Give the parent a size.
- Hidden, absolute and `fill_container` children do not contribute to `fit_content`.
- Text with `textGrowth: "auto"` never wraps, whatever width you set.
- `justifyContent` acts on the main axis: vertical inside a `layout: "vertical"` frame.
- `x`/`y` are ignored inside a layout; use `layoutPosition: "absolute"` to opt out.

## .pen node reference

A `.pen` file is JSON:

```json
{
  "version": "2.26",
  "themes": { "mode": ["light", "dark"] },
  "imports": { "lib": "./brand.lib.pen" },
  "variables": { "brand": { "type": "color", "value": "#7C5CFF" } },
  "children": [ { "type": "page", "id": "page", "name": "Page 1", "children": [] } ]
}
```

In a paged document, root `children` are pages. A page holds one canvas. A legacy file whose root contains layers is exposed as one page during editing and saved back as a flat canvas. It cannot hold multiple pages. Ids are unique across the document; names are not.

### Common properties (every node)

| Property | Meaning |
| --- | --- |
| `id` | unique id, generated on insert; never set it yourself |
| `type` | node type, see below |
| `name` | human readable name; set it on every node |
| `x`, `y` | position relative to the parent's top-left corner |
| `width`, `height` | number, `"fill_container"`, `"fit_content"` (+ `(fallback)`) |
| `rotation` | degrees counter-clockwise around the top-left corner |
| `opacity` | 0..1 |
| `enabled` | `false` hides the node and its subtree |
| `flipX`, `flipY` | mirror the node |
| `layoutPosition` | `"auto"` or `"absolute"` |
| `theme` | `{ axis: value }`, applies to the subtree |
| `context` | free-form string used by code components |
| `metadata` | `{ type, ... }` |
| `visible` | not supported; use `enabled` |

### Containers

#### page
`{ type: "page", id, name, children }`. Top-level nodes use page coordinates.

#### frame
A box that can lay out children. Defaults: `layout: "horizontal"`, `fit_content` both axes.
Extra properties: `layout`, `gap`, `padding`, `justifyContent`, `alignItems`, `clip`,
`cornerRadius`, `fill`, `stroke`, `effect`, `slot`, `placeholder`.

#### group
`{ type: "group", children }`. No layout of its own; children keep absolute coordinates.

#### variants
A frame that groups the variants of a component. `reusable` lists the axes:
`{ size: ["md", "lg"], state: ["default", "disabled"] }`. Each child component sets
`reusable: { size: "lg" }`. Reference it with `{ type: "ref", ref: variantsId, variant: { size: "lg" } }`.

### Shapes

| Type | Extra properties |
| --- | --- |
| `rectangle` | `cornerRadius` (number or `[tl,tr,br,bl]`) |
| `ellipse` | `innerRadius` (0..1 ring), `startAngle`, `sweepAngle` (degrees CCW) |
| `polygon` | `polygonCount`, `cornerRadius` |
| `path` | `geometry` (SVG path data), `viewBox` `[x,y,w,h]`, `fillRule` |
| `note` | `content`, `color` (default `#FEE484`) |
| `icon` | `library`, `icon`, `weight`; Lucide renders as SVG. Other icon sets use placeholders. |
| `script` | `scriptUri`, `inputs` — rendered as a placeholder |
| `browser` | `url`, `deviceId`, `zoom` — rendered as a placeholder |

### text

```json
{ "type": "text", "content": "Hello", "fontFamily": "Inter", "fontSize": 16,
  "fontWeight": "400", "lineHeight": 1.4, "letterSpacing": 0,
  "textAlign": "left", "textAlignVertical": "top",
  "textGrowth": "auto", "underline": false, "strikethrough": false, "href": null }
```

`fontWeight` accepts `"400"`, `"600"`, `"bold"`, `"semibold"`, ... `textGrowth`
`auto | fixed-width | fixed-width-height`. Text needs `fill` to be visible.

### ref (component instance)

```json
{ "type": "ref", "ref": "componentId", "variant": { "size": "lg" },
  "descendants": { "childId": { "content": "New label" } },
  "width": 320 }
```

- Use a descendant ID directly, or join nested instance IDs and the target descendant ID with `/` (for example, `innerInstance/label`).
- An entry without `type` merges properties into that descendant; an entry with
  `type` replaces it.
- Inside an instance, address a descendant as `"instanceId/childId"`; `Update`
  and `Replace` write to `descendants` for you. `Delete` inside an instance sets
  `enabled: false`. `Insert` inside an instance fails.
- `reusable: true` on a node makes it a component; `Copy` of it creates a `ref`.

### Paint

`fill` and `stroke` take a hex color, a `$variable`, or a paint object, or an array
of them:

```json
{ "type": "color", "color": "#7C5CFF", "enabled": true, "blendMode": "normal" }
{ "type": "gradient", "gradientType": "linear", "rotation": 0,
  "colors": [{ "color": "#7C5CFF", "position": 0 }, { "color": "#FF7A18", "position": 1 }] }
{ "type": "image", "url": "./images/hero.png", "mode": "cover", "opacity": 1 }
```

Local raster and static SVG fills render from paths relative to the `.pen` file or from supported base64 data URIs. Use simple vectors and local `#id` references; stylesheets, external resources, scripts, filters and masks are not supported in SVG fills. If a fill is skipped, inspect the layer warning and `npx --yes @divlet/peen assets` (`renderable`, `renderReason` or `reason`).

Unsupported in SVG and raster renders (warned, not fatal): `mesh_gradient`, `shader` fills, `background_blur`, shader effects, and `angular` gradients (drawn radial). HTML export uses CSS backdrop filters for `background_blur`.

### Stroke

`strokeWidth` (number or `{top,right,bottom,left}`), `strokeAlignment`
`inner|center|outer`, `strokeLinecap`, `strokeLinejoin`, `strokeDash` `[a, b]`.
The renderer also reads legacy strokes of the form `{fill, thickness, align}` without rewriting them on disk. Prefer the flat fields above when making edits.

### Effects

```json
{ "type": "shadow", "shadowType": "outer", "offset": { "x": 0, "y": 8 },
  "blur": 24, "color": "#00000033" }
{ "type": "blur", "radius": 8 }
```

For export limits, see [Paint](#paint).

### Variables and themes

```json
"variables": {
  "brand": { "type": "color", "value": "#7C5CFF" },
  "bg": { "type": "color", "value": [
    { "value": "#FFFFFF", "theme": { "mode": "light" } },
    { "value": "#0B0B12", "theme": { "mode": "dark" } }
  ] }
}
```

Reference with `"$brand"`. A node's `theme` selects the values for its subtree.

### Sizing rules

- `fill_container`: the parent's inner size. In a `fit_content` parent, a
  `fill_container` child contributes nothing and ends up at size 0 (or its fallback).
- `fit_content`: the combined size of the children that count (hidden, absolute and
  `fill_container` children do not).
- A `fit_content` frame with no counting children collapses to 0 unless it has a fallback.
- `layout: "none"` frames size to the union of their children's boxes.
