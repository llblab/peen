import test from "node:test";
import assert from "node:assert/strict";
import {
  createDocument, parseDocument, serializeDocument, insertNode, updateNode, copyNode,
  replaceNode, moveNode, deleteNode, resolvePath, setVariables, resolveVariables,
  findNode, lookup,
} from "../src/doc.mjs";

const page = (doc) => doc.children[0];

test("a new document has one page with the id page", () => {
  const doc = createDocument();
  assert.equal(doc.children.length, 1);
  assert.equal(doc.children[0].id, "page");
  assert.deepEqual(doc.children[0].children, []);
});

test("documents round-trip through JSON without leaking internals", () => {
  const doc = createDocument();
  insertNode(doc, "document", { type: "page", name: "Second" });
  const text = serializeDocument(doc);
  const reparsed = parseDocument(text);
  assert.equal(reparsed.children.length, 2);
  assert.ok(!text.includes("__instance"));
});

test("insert generates unique ids and keeps parentage", () => {
  const doc = createDocument();
  const a = insertNode(doc, "page", { type: "frame", name: "A" });
  const b = insertNode(doc, a, { type: "text", name: "B", content: "hi" });
  assert.notEqual(a, b);
  assert.equal(findNode(doc, b).name, "B");
  assert.equal(findNode(doc, a).children[0].id, b);
});

test("insert rejects percentages, unknown types and children on shapes", () => {
  const doc = createDocument();
  assert.throws(() => insertNode(doc, "page", { type: "nope" }), /unknown node type/);
  assert.throws(() => insertNode(doc, "page", { type: "frame", width: "50%" }), /not supported/);
  const rect = insertNode(doc, "page", { type: "rectangle", width: 10, height: 10 });
  assert.throws(() => insertNode(doc, rect, { type: "text", content: "x" }), /cannot have children/);
});

test("update merges but cannot change id, type or children", () => {
  const doc = createDocument();
  const id = insertNode(doc, "page", { type: "frame", name: "A", width: 100 });
  updateNode(doc, id, { width: 200, fill: "#fff" });
  assert.equal(findNode(doc, id).width, 200);
  assert.throws(() => updateNode(doc, id, { type: "text" }), /cannot change/);
  assert.throws(() => updateNode(doc, id, { id: "other" }), /cannot change/);
  assert.throws(() => updateNode(doc, id, { children: [] }), /cannot change children/);
});

test("copy of a plain node deep-copies with new ids", () => {
  const doc = createDocument();
  const id = insertNode(doc, "page", { type: "frame", name: "A", children: [{ type: "text", content: "x" }] });
  const copyId = copyNode(doc, id, "page");
  const copy = findNode(doc, copyId);
  assert.notEqual(copyId, id);
  assert.notEqual(copy.children[0].id, findNode(doc, id).children[0].id);
});

test("copy of a component creates a ref instance", () => {
  const doc = createDocument();
  const card = insertNode(doc, "page", { type: "frame", name: "Card", reusable: true, children: [{ type: "text", content: "x" }] });
  const instance = copyNode(doc, card, "page", { name: "Card instance" });
  const node = findNode(doc, instance);
  assert.equal(node.type, "ref");
  assert.equal(node.ref, card);
});

test("copying a component into itself falls back to a plain copy", () => {
  const doc = createDocument();
  const card = insertNode(doc, "page", { type: "frame", name: "Card", reusable: true });
  const inner = insertNode(doc, card, { type: "frame", name: "Inner" });
  const copy = copyNode(doc, card, inner);
  assert.equal(findNode(doc, copy).type, "frame");
});

test("replace keeps the position and returns a new id", () => {
  const doc = createDocument();
  const a = insertNode(doc, "page", { type: "frame", name: "A" });
  const b = insertNode(doc, "page", { type: "frame", name: "B" });
  const replaced = replaceNode(doc, a, { type: "text", name: "T", content: "x", fill: "#000" });
  assert.equal(page(doc).children[0].id, replaced);
  assert.equal(page(doc).children[1].id, b);
});

test("move reorders and reparents", () => {
  const doc = createDocument();
  const a = insertNode(doc, "page", { type: "frame", name: "A" });
  const b = insertNode(doc, "page", { type: "frame", name: "B" });
  moveNode(doc, b, "page", 0);
  assert.deepEqual(page(doc).children.map((n) => n.id), [b, a]);
  const inner = insertNode(doc, a, { type: "frame", name: "Inner" });
  moveNode(doc, inner, b);
  assert.equal(findNode(doc, b).children[0].id, inner);
  assert.throws(() => moveNode(doc, b, inner), /own subtree/);
});

test("deleting the last page leaves an empty Page 1", () => {
  const doc = createDocument();
  deleteNode(doc, "page");
  assert.equal(doc.children.length, 1);
  assert.equal(doc.children[0].name, "Page 1");
  assert.deepEqual(doc.children[0].children, []);
});

test("pages can be inserted, moved and copied", () => {
  const doc = createDocument();
  const p2 = insertNode(doc, "document", { type: "page", name: "Checkout" });
  assert.equal(doc.children.length, 2);
  moveNode(doc, p2, "document", 0);
  assert.equal(doc.children[0].id, p2);
  const copy = copyNode(doc, p2, "document", { name: "Checkout v2" });
  assert.equal(doc.children.at(-1).id, copy);
  assert.throws(() => insertNode(doc, p2, { type: "page" }), /pages can only be inserted/);
});

test("instance paths resolve and write descendant overrides", () => {
  const doc = createDocument();
  const card = insertNode(doc, "page", { type: "frame", name: "Card", reusable: true });
  const label = insertNode(doc, card, { type: "text", content: "Old", fill: "#000" });
  const instance = copyNode(doc, card, "page");
  const resolved = resolvePath(doc, `${instance}/${label}`);
  assert.equal(resolved.instance.relPath, label);
  updateNode(doc, `${instance}/${label}`, { content: "New" });
  assert.deepEqual(findNode(doc, instance).descendants[label], { content: "New" });
  deleteNode(doc, `${instance}/${label}`);
  assert.equal(findNode(doc, instance).descendants[label].enabled, false);
  assert.throws(() => insertNode(doc, instance, { type: "text", content: "x" }), /component instance/);
});

test("variants resolve to the matching component", () => {
  const doc = createDocument();
  const variants = insertNode(doc, "page", {
    type: "variants",
    reusable: { size: ["md", "lg"] },
    children: [],
  });
  const md = insertNode(doc, variants, { type: "frame", name: "md", reusable: { size: "md" } });
  const lg = insertNode(doc, variants, { type: "frame", name: "lg", reusable: { size: "lg" } });
  const instance = copyNode(doc, variants, "page", { variant: { size: "lg" } });
  const node = findNode(doc, instance);
  assert.equal(node.type, "ref");
  assert.deepEqual(node.variant, { size: "lg" });
  assert.ok(findNode(doc, lg));
  assert.ok(findNode(doc, md));
});

test("variables resolve with themes and validate their shape", () => {
  const doc = createDocument();
  setVariables(doc, {
    accent: { type: "color", value: "#7C5CFF" },
    bg: { type: "color", value: [
      { value: "#FFFFFF", theme: { mode: "light" } },
      { value: "#0B0B12", theme: { mode: "dark" } },
    ] },
  });
  assert.deepEqual(doc.themes, { mode: ["light", "dark"] });
  const node = { theme: { mode: "dark" }, fill: "$bg", stroke: "$accent" };
  const resolved = resolveVariables(doc, node, {});
  assert.equal(resolved.fill, "#0B0B12");
  assert.equal(resolved.stroke, "#7C5CFF");
  assert.throws(() => setVariables(doc, { bad: "#fff" }), /must be an object/);
  assert.throws(() => setVariables(doc, { bad: { type: "color" } }), /missing value/);
});

test("library nodes are addressable through lookup", () => {
  const doc = createDocument();
  doc.__libraries = { nodes: { libComp: { id: "libComp", type: "frame", name: "Lib", reusable: true } } };
  assert.equal(lookup(doc, "libComp").name, "Lib");
  const instance = insertNode(doc, "page", { type: "ref", ref: "libComp" });
  assert.equal(findNode(doc, instance).ref, "libComp");
});
