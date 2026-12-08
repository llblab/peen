import {
  attachLibrary, copyNode, createDocument, deleteNode, documentData, expandNode, findLayoutNode, getStyle,
  insertNode, layoutDocument, layoutEntries, layoutFor, listStyles, lookup, moveNode, parseDocument,
  PenError, polygonPath, replaceNode, resolveOccurrences, resolvePath, resolveRefTarget, resourceReferences, serializeDocument,
  setVariables, updateNode, variableValue,
  type PenDiagnostic, type PenDocumentData, type PenNodeInput,
} from "@divlet/peen/core";
import {
  assetInventory, createRunner, describeAsset, meshWorkBudget, renderMeshPaint, renderPageSvg, Session,
  type RenderArtifact,
} from "@divlet/peen";

function check(value: unknown, why: string): asserts value {
  if (!value) throw new Error(why);
}
function equal(actual: unknown, expected: unknown, why: string) {
  check(JSON.stringify(actual) === JSON.stringify(expected),
    `${why}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}
function rejectEdit(action: () => void, code: string) {
  let thrown;
  try { action(); }
  catch (error) { thrown = error; }
  check(thrown instanceof PenError && thrown.code === code, `expected edit to reject with ${code}`);
}
const saved: PenDocumentData = {
  version: "2.8",
  metadata: { editorField: "preserve" },
  imports: { brand: "./brand.pen" },
  themes: { mode: ["light", "dark"] },
  variables: { width: { type: "number", value: [{ value: 30 }, { value: 42, theme: { mode: "dark" } }] } },
  children: [
    { type: "frame", id: "card", reusable: true, x: 7, y: 3, width: "$width", height: 24,
      layout: "none", children: [
        { type: "rectangle", id: "photo", width: 10, height: 8, fill: { type: "image", url: "././hero.svg" } },
        { type: "text", id: "label", content: "Before", fill: "$missing", x: 11 },
        { type: "frame", id: "bucket", width: 2, height: 2, children: [] },
      ] },
    { type: "ref", id: "instance", ref: "card", x: 75, theme: { mode: "dark" },
      descendants: { label: { content: "After", fill: "#111111" } } },
    { type: "ref", id: "imported", ref: "brand:logo", x: 130 },
    { type: "ref", id: "missing", ref: "not-saved", x: 140 },
    { type: "frame", id: "cycle", width: 12, height: 12, children: [{ type: "ref", id: "recurse", ref: "cycle" }] },
    { type: "future", id: "foreign", width: "50%", height: 5, customPayload: [2, "text"] },
    { type: "ref", id: "declared", enabled: false, ref: "card",
      descendants: { photo: { fill: { type: "image", url: "alternate.webp" } } } },
  ],
};
const library = JSON.stringify({ version: "2.8", variables: { ink: { type: "color", value: "#2468AC" } },
  children: [{ type: "rectangle", id: "logo", reusable: true, width: 6, height: 6, fill: "$ink" }] });
const doc = parseDocument(saved);
equal(documentData(doc), { ...saved, children: saved.children }, "legacy shape and metadata");
equal(doc.children[0].type, "page", "normalized canvas");
equal(attachLibrary(doc, "brand", library).nodes, ["brand:logo"], "mounted component ids");
equal(lookup(doc, "brand:logo")?.fill, "$brand:ink", "library-scoped token");
check(!serializeDocument(doc).includes("__libraries"), "library state was serialized");
equal(variableValue(doc, "width", { mode: "dark" }), 42, "theme override");
const instance = lookup(doc, "instance");
check(instance, "instance not found");
equal(resolveRefTarget(doc, instance)?.id, "card", "instance source");
const expanded = expandNode(doc, instance);
equal(expanded.children?.[1].content, "After", "expanded override");
check(expanded.theme, "expanded theme");
expanded.theme.mode = "light";
equal(instance.theme?.mode, "dark", "expanded instance must be detached");
const structural = resolvePath(doc, "photo");
check(!structural.isDocument && structural.parent, "structural parent");
equal(structural.parent.id, "card", "structural ancestry");
const hit = resolvePath(doc, "instance/label");
check(!hit.isDocument && hit.instance, "virtual instance descendant");
equal(hit.node.content, "After", "virtual descendant content");

const diagnostics: PenDiagnostic[] = [];
const { pages: [page] } = layoutDocument(doc, { onDiagnostic: (diagnostic) => diagnostics.push(diagnostic) });
const placed = new Map(layoutEntries(page.root));
equal(placed.get("instance")?.bounds, { x: 75, y: 3, width: 42, height: 24 }, "page geometry");
equal(placed.get("instance/photo")?.bounds.x, 75, "descendant geometry");
equal(placed.get("imported")?.node.fill, "#2468AC", "resolved library paint");
equal(findLayoutNode(layoutFor(doc, "instance/label").pages[0].root, "instance/label")?.node.content,
  "After", "targeted layout");
for (const [code, nodeId] of [["unresolved-variable", "label"], ["unresolved-component", "missing"],
  ["cyclic-component", "recurse/recurse"], ["unsupported-node-type", "foreign"], ["unsupported-layout-property", "foreign"]]) {
  check(diagnostics.some((d) => d.code === code && d.nodeId === nodeId), `missing diagnostic ${code}: ${JSON.stringify(diagnostics)}`);
}
const refs = resourceReferences(doc);
check(refs.some((asset) => asset.kind === "library" && asset.alias === "brand"), "missing saved library address");
check(refs.some((asset) => asset.kind === "image" && asset.source === "alternate.webp" && asset.overridePath === "photo"),
  "missing disabled override resource");
check(listStyles().some(({ name }) => name === "Warm Paper"), "style listing");
equal(getStyle("Warm Paper", { brand: "#112233" }).colors.accent, "#112233", "style parameters");

const inputNode: PenNodeInput = { type: "rectangle", width: 8, height: 8 };
const newDoc = createDocument();
const inserted = insertNode(newDoc, newDoc.children[0].id, inputNode);
updateNode(newDoc, inserted, { name: "Programmatic" });
equal(lookup(newDoc, inserted)?.name, "Programmatic", "direct edit");
const occurrence = resolveOccurrences(newDoc)[0].children[0];
equal(occurrence.layout.width, { mode: "fixed", value: 8 }, "installed occurrence layout");
equal(occurrence.sourceId, inserted, "installed occurrence identity");
check(polygonPath(32, 32, 3, 2).includes("A2 2"), "installed polygon path");
equal(renderMeshPaint({ type: "mesh_gradient", enabled: false }, { budget: meshWorkBudget() }), null, "installed mesh API");
const changed = replaceNode(newDoc, inserted, { type: "ellipse", width: 9, height: 8 });
equal(lookup(parseDocument(serializeDocument(newDoc)), changed)?.type, "ellipse", "edit round trip");
setVariables(doc, { newToken: { type: "boolean", value: true } });
check(!saved.variables?.newToken, "original object was changed");

const beforeBadEdits = serializeDocument(doc);
const badTree: PenNodeInput = { type: "frame", children: [{ type: "page" }] };
rejectEdit(() => insertNode(doc, "card", badTree), "invalid-node");
rejectEdit(() => replaceNode(doc, "card", badTree), "invalid-node");
rejectEdit(() => insertNode(doc, "instance/bucket", inputNode), "invalid-edit");
rejectEdit(() => copyNode(doc, "label", "instance/bucket"), "invalid-edit");
rejectEdit(() => moveNode(doc, "label", "instance/bucket"), "invalid-edit");
rejectEdit(() => setVariables(doc, JSON.parse('{"bad":{"type":"string","value":[null]}}')), "invalid-edit");
rejectEdit(() => replaceNode(doc, "instance/label", { type: "ellipse", id: "photo" }), "duplicate-node-id");
rejectEdit(() => replaceNode(doc, "instance/label", { type: "frame", children: [{ type: "ellipse", id: "photo" }] }),
  "duplicate-node-id");
equal(serializeDocument(doc), beforeBadEdits, "rejected edits must leave the document intact");
const replacement = replaceNode(doc, "instance/label", { type: "ellipse", id: "replacement", width: 5, height: 5 });
equal(replacement, "replacement", "replace returns the actual override ID");
equal(resolvePath(parseDocument(serializeDocument(doc)), `instance/${replacement}`).node.type,
  "ellipse", "instance replacement address after a round trip");

const renamed = parseDocument({ children: [
  { type: "frame", id: "source", reusable: true, children: [{ type: "rectangle", id: "a" }, { type: "rectangle", id: "b" }] },
  { type: "ref", id: "i", ref: "source" },
] });
for (const [old, id] of [["a", "x"], ["x", "a"], ["a", "y"], ["b", "a"]]) {
  equal(replaceNode(renamed, `i/${old}`, { type: "ellipse", id }), id, "returned instance ID");
  equal(resolvePath(renamed, `i/${id}`).node.type, "ellipse", "returned instance ID is addressable");
}
const beforeConflictingReplacement = serializeDocument(renamed);
rejectEdit(() => replaceNode(renamed, "i/a", { type: "ellipse", id: "i" }), "duplicate-node-id");
rejectEdit(() => replaceNode(renamed, "i/a", { type: "ellipse", id: "x" }), "invalid-edit");
rejectEdit(() => updateNode(renamed, "i/a", { name: "Do not affect i/y" }), "invalid-edit");
rejectEdit(() => deleteNode(renamed, "i/a"), "invalid-edit");
equal(serializeDocument(renamed), beforeConflictingReplacement, "ambiguous edits must leave the document intact");
const renamedPage = layoutFor(parseDocument(serializeDocument(renamed)), "i").pages[0];
equal([...layoutEntries(renamedPage.root)].map(([id]) => id).filter((id) => id.startsWith("i/")), ["i/y", "i/a"],
  "instance addresses remain unique across a round trip");
const layered = parseDocument({ children: [
  { type: "frame", id: "source", reusable: true, children: [
    { type: "frame", id: "box", children: [{ type: "rectangle", id: "a" }] },
  ] },
  { type: "ref", id: "i", ref: "source", descendants: { "box/a": { name: "First" }, a: { x: 2 } } },
] });
updateNode(layered, "i/box/a", { fill: "#101010" });
const layeredNode = resolvePath(layered, "i/a").node;
equal([layeredNode.name, layeredNode.x, layeredNode.fill], ["First", 2, "#101010"],
  "field insertion order alone does not make an edit ambiguous");
const malformed = parseDocument({ children: [
  { type: "frame", id: "source", reusable: true, children: [{ type: "rectangle", id: "a" }] },
  { type: "ref", id: "i", ref: "source", descendants: { a: { type: "frame", children: [null] } } },
] });
rejectEdit(() => layoutFor(malformed, "i"), "invalid-node");
const shadowed = parseDocument({ children: [
  { type: "frame", id: "source", reusable: true, children: [{ type: "rectangle", id: "a" }] },
  { type: "ref", id: "i", ref: "source", descendants: { a: { type: "ellipse", id: "i" } } },
] });
const beforeShadowed = serializeDocument(shadowed);
rejectEdit(() => updateNode(shadowed, "i/i", { name: "Do not affect i" }), "invalid-edit");
rejectEdit(() => deleteNode(shadowed, "i/i"), "invalid-edit");
equal(serializeDocument(shadowed), beforeShadowed, "a saved ambiguous ID must not edit the instance root");

for (const [input, code] of [
  ["{", "invalid-json"],
  [{ children: [{ type: "rectangle", id: "d" }, { type: "ellipse", id: "d" }] }, "duplicate-node-id"],
] as const) {
  let thrown;
  try { parseDocument(input); }
  catch (error) { thrown = error; }
  check(thrown instanceof Error && "code" in thrown && thrown.code === code, `missing error code ${code}`);
  check(code === "invalid-json" ? thrown instanceof SyntaxError : thrown instanceof PenError, "error class changed");
}

const paged = Session.from({ children: [
  { type: "page", id: "first-page" },
  { type: "page", id: "second-page", children: [{ type: "rectangle", id: "tile", width: 10, height: 12 }] },
] });
const blank = replaceNode(paged.doc, "first-page", { type: "page", name: "Blank" });
equal(lookup(paged.doc, blank)?.children, [], "replacement page has a child array immediately");
const [tile] = (await paged.renderNodes(["tile"], "svg")).outputs;
check(tile.format === "svg" && tile.width === 10 && tile.height === 12, "other pages remain renderable without a reload");

const bytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="#ff0000"/></svg>');
const resolved: string[] = [];
const session = Session.from(JSON.stringify(saved), { libraries: { brand: library }, readAsset: (url) => {
  resolved.push(url);
  return url === "./hero.svg" ? bytes : null;
} });
const [asset] = assetInventory(session, "instance");
equal(describeAsset(asset).status, "available", "in-memory inventory");
check(asset.renderable && asset.read, "in-memory SVG unavailable");
equal([...asset.read()], [...bytes], "raw source bytes");
const { outputs: [svg] } = await session.renderNodes(["instance"], "svg");
check(svg.format === "svg" && svg.data.includes("data:image/svg+xml;base64,") && svg.data.includes("After"), "SVG rendering");
const { outputs: [png] } = await session.renderNodes(["instance"], "png", { scale: 1 });
check(png.format === "png" && png.data[0] === 137 && png.data[1] === 80, "PNG rendering");
const { outputs: [pdf] } = await session.renderNodes(["instance", "imported"], "pdf");
check(pdf.format === "pdf" && String.fromCharCode(...pdf.data.slice(0, 4)) === "%PDF", "PDF rendering");
const { outputs: [html] } = await session.renderNodes(["instance"], "html-css");
check(html.format === "html-css" && html.data.includes("After"), "HTML rendering");
check(resolved.length > 0 && resolved.every((address) => address === "./hero.svg"), "asset address must match between render and inventory");

const offline = Session.from(saved);
const renderDiagnostics: PenDiagnostic[] = [];
const { warnings } = await offline.renderNodes(["instance"], "svg", { onDiagnostic: (d) => renderDiagnostics.push(d) });
check(renderDiagnostics.some((d) => d.code === "image-unavailable") && warnings.size > 0, "missing bytes not diagnosed");
check(renderDiagnostics.some((d) => d.code === "library-unavailable"), "missing library not diagnosed");
const offlineAsset = assetInventory(offline, "instance")[0];
equal(offlineAsset.status, "missing", "no implicit current-directory read");
check(!offlineAsset.read, "missing asset was readable");

const run = createRunner(session, { allowScreenshots: false });
await run({ input: 'Update("instance/label", {content: "From sandbox"})' });
equal(resolvePath(session.doc, "instance/label").node.content, "From sandbox", "legacy programmatic runner");
const [legacyTarget] = session.targets(["instance"]);
check(session.svgFor(legacyTarget).svg.includes("From sandbox"), "layout cache not invalidated");
check(renderPageSvg(session.page(session.activePageId)!).svg.includes("From sandbox"), "legacy SVG export");
void (svg satisfies RenderArtifact);
