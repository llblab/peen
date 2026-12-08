import test from "node:test";
import assert from "node:assert/strict";
import { findLayoutNode, layoutDocument, parseDocument, resolveOccurrences } from "@divlet/peen/core";

const design = (children, variables) => parseDocument({ version: "2.26", variables, children: [{ id: "page", type: "page", children }] });
const card = { type: "frame", id: "card", reusable: true, width: 160, height: 64, children: [
  { type: "text", id: "label", content: "Before", fill: "$ink", extra: { title: "$ink" } },
  { type: "rectangle", id: "muted", enabled: false, width: 8, height: 8 },
] };
const wrapper = { type: "frame", id: "wrapper", reusable: true, children: [{ type: "ref", id: "nested", ref: "card" }] };
const ink = { ink: { type: "color", value: "#123456" } };

test("occurrences retain nested component roots, replacement addresses, variables, and hidden layers", () => {
  const doc = design([card, wrapper, { type: "ref", id: "use", ref: "wrapper", descendants: {
    "nested/label": { id: "badge", type: "rectangle", width: 16, height: 8, fill: "$ink", extra: { title: "$ink" } },
  } }], ink);
  const before = structuredClone(doc);
  const [page] = resolveOccurrences(doc, { opaqueFields: ["extra"] });
  const use = page.children[2], nested = use.children[0];
  const [badge, muted] = nested.children;
  assert.deepEqual([use.address, use.authoredAddress, use.sourceId, use.instanceId], ["use", "use", "wrapper", "use"]);
  assert.deepEqual([nested.address, nested.authoredAddress, nested.sourceId, nested.instanceId], ["use/nested", "use/nested", "card", "nested"]);
  assert.deepEqual([badge.address, badge.authoredAddress, badge.sourceId, badge.replacement], ["use/nested/badge", "use/nested/label", "badge", true]);
  assert.equal(badge.authored.fill, "$ink");
  assert.equal(badge.node.fill, "#123456");
  assert.equal(nested.layout.flow, "horizontal");
  assert.deepEqual(badge.layout.width, { mode: "fixed", value: 16 });
  assert.deepEqual(badge.node.extra, { title: "$ink" });
  assert.equal(muted.node.enabled, false);
  assert.equal(muted.address, "use/nested/muted");
  assert.ok(!Object.keys(nested.node).some(key => key.startsWith("__")));
  const rendered = layoutDocument(doc).pages[0].root;
  assert.equal(findLayoutNode(rendered, badge.address).node.fill, badge.node.fill);
  assert.equal(findLayoutNode(rendered, muted.address), null);
  badge.node.extra.title = "Not the source";
  assert.deepEqual(doc, before);
});

test("occurrences report parsed layout intent instead of inferred absolute coordinates", () => {
  const frame = { type: "frame", id: "parent", layout: "vertical", width: "fit_content(120)", padding: ["$gap", 7], gap: "$gap", children: [
    { type: "rectangle", id: "flex", width: "fill_container", height: 24 },
    { type: "rectangle", id: "fixed", layoutPosition: "absolute", width: 10, height: 10 },
  ] };
  const [page] = resolveOccurrences(design([frame], { gap: { type: "number", value: 4 } }));
  const parent = page.children[0];
  assert.deepEqual(parent.layout, { flow: "vertical", width: { mode: "fit", fallback: 120 }, height: { mode: "auto" }, absolute: false,
    padding: { top: 4, right: 7, bottom: 4, left: 7 }, gap: 4, alignItems: "start", justifyContent: "start" });
  assert.deepEqual(parent.authored.padding, ["$gap", 7]);
  assert.deepEqual(parent.children[0].layout.width, { mode: "fill", fallback: undefined });
  assert.equal(parent.children[1].layout.absolute, true);
});

test("occurrence expansion refuses dangling, ambiguous and cyclic references", () => {
  const ref = { type: "ref", id: "use", ref: "wrapper" };
  for (const [descendants, nodeId] of [
    [{ "nested/missing": { content: "bad" } }, "use/nested/missing"],
    [{ nested: { type: "rectangle", id: "replacement" }, "nested/label": { content: "bad" } }, "use/nested/label"],
    [{ "nested/label": { id: "muted", type: "rectangle" } }, "use/nested/label"],
  ]) assert.throws(() => resolveOccurrences(design([card, wrapper, { ...ref, descendants }], ink)), { code: "invalid-override", nodeId });
  assert.throws(() => resolveOccurrences(design([ref])), { code: "unresolved-component", nodeId: "use" });
  const cyclic = { type: "frame", id: "component", children: [{ type: "ref", id: "back", ref: "component" }] };
  assert.throws(() => resolveOccurrences(design([cyclic])), { code: "cyclic-component" });
});

test("strict occurrence reads refuse reusing a sibling ID regardless of override order", () => {
  const definition = { type: "frame", id: "def", children: [{ id: "a", type: "rectangle" }, { id: "b", type: "rectangle" }] };
  const ref = { type: "ref", id: "use", ref: "def" };
  const entries = [["a", { id: "b", type: "rectangle", width: 10 }], ["b", { id: "c", type: "rectangle", width: 20 }]];
  for (const order of [entries, [...entries].reverse()]) {
    const doc = design([definition, { ...ref, descendants: Object.fromEntries(order) }]);
    assert.throws(() => resolveOccurrences(doc), { code: "invalid-override", nodeId: "use/a" });
  }
  assert.throws(() => resolveOccurrences(design([definition, { ...ref, descendants: { use: { id: "elsewhere", type: "text" } } }])), { code: "invalid-override", nodeId: "use/use" });
  const nested = { ...definition, children: [{ type: "frame", id: "parent", children: [{ id: "leaf", type: "text" }] }] };
  assert.throws(() => resolveOccurrences(design([nested, { ...ref, descendants: { leaf: { content: "bad" }, parent: { type: "text", id: "replacement" } } }])), { code: "invalid-override", nodeId: "use/leaf" });
  assert.throws(() => resolveOccurrences(design([definition, { ...ref, descendants: {
    a: { type: "frame", id: "other", children: [{ id: "b", type: "text" }] }, b: { type: "text", id: "c" },
  } }])), { code: "invalid-override", nodeId: "use/a" });
  const enclosing = { ...wrapper, children: [{ ...wrapper.children[0], descendants: { label: { id: "badge", type: "rectangle" } } }] };
  assert.throws(() => resolveOccurrences(design([card, enclosing, { id: "use", type: "ref", ref: "wrapper", descendants: { "nested/label": { width: 20 } } }], ink)), { code: "invalid-override", nodeId: "use/nested/label" });
});

test("occurrence lookup and resolved output are included in work bounds", () => {
  const doc = parseDocument({ version: "2.26", children: [
    { type: "page", id: "wide", children: Array.from({ length: 4000 }, (_, i) => ({ id: `source${i}`, type: "rectangle" })) },
    { type: "page", id: "uses", children: Array.from({ length: 300 }, (_, i) => ({ id: `use${i}`, type: "ref", ref: "source0" })) },
  ] });
  assert.throws(() => resolveOccurrences(doc, { pages: [doc.children[1]] }), { code: "layout-limit", message: "occurrence lookups exceed the expansion budget" });
  const variable = { long: { type: "string", value: "x".repeat(2 * 1024 * 1024) } };
  const layers = Array.from({ length: 20 }, (_, i) => ({ id: `label${i}`, type: "text", content: "$long" }));
  assert.throws(() => resolveOccurrences(design(layers, variable)), { code: "layout-limit", message: "occurrence data exceeds the expansion budget" });
});

test("occurrence work is bounded before a large component clone is made", () => {
  const doc = design([{ ...card, padding: " ".repeat(17 * 1024 * 1024) }, { type: "ref", id: "use", ref: "card" }]);
  assert.throws(() => resolveOccurrences(doc), { code: "layout-limit" });
});
