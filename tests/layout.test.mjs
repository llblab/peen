import test from "node:test";
import assert from "node:assert/strict";
import { createDocument, insertNode, updateNode } from "../src/doc.mjs";
import { layoutDocument, findLayoutNode, measure } from "../src/layout.mjs";
import { createRunner } from "../src/execute.mjs";
import { Session } from "../src/session.mjs";

function build(fn) {
  const doc = createDocument();
  fn(doc);
  return layoutDocument(doc, { warnings: new Set() }).pages[0];
}

test("fixed sizes are honoured and page bounds cover the content", () => {
  const page = build((doc) => {
    insertNode(doc, "page", { type: "frame", name: "A", x: 0, y: 0, width: 320, height: 200 });
    insertNode(doc, "page", { type: "rectangle", name: "B", x: 400, y: 50, width: 100, height: 100 });
  });
  assert.equal(page.width, 500);
  assert.equal(page.height, 200);
  const a = findLayoutNode(page.root, page.root.children[0].node.id);
  assert.equal(a.width, 320);
});

test("fit_content hugs children, fill_container takes the parent box", () => {
  const page = build((doc) => {
    const card = insertNode(doc, "page", {
      type: "frame", name: "Card", width: 400, height: "fit_content",
      layout: "vertical", padding: 20, gap: 10,
    });
    insertNode(doc, card, { type: "frame", name: "Row", width: "fill_container", height: 40 });
    insertNode(doc, card, { type: "rectangle", name: "Block", width: 100, height: 60 });
  });
  const card = page.root.children[0];
  assert.equal(card.width, 400);
  assert.equal(card.height, 40 + 60 + 10 + 40); // padding 20 top/bottom + children + gap
  const row = card.children[0];
  assert.equal(row.width, 360);
  assert.equal(row.x, 20);
  assert.equal(row.y, 20);
});

test("justifyContent and alignItems place children inside the box", () => {
  const page = build((doc) => {
    const box = insertNode(doc, "page", {
      type: "frame", name: "Box", width: 300, height: 200, layout: "horizontal",
      justifyContent: "center", alignItems: "center", gap: 10,
    });
    insertNode(doc, box, { type: "rectangle", name: "A", width: 50, height: 50 });
    insertNode(doc, box, { type: "rectangle", name: "B", width: 50, height: 50 });
  });
  const box = page.root.children[0];
  const [a, b] = box.children;
  assert.equal(a.x, (300 - 110) / 2);
  assert.equal(a.y, 75);
  assert.equal(b.x, a.x + 60);
});

test("space_between distributes the leftover space", () => {
  const page = build((doc) => {
    const box = insertNode(doc, "page", {
      type: "frame", name: "Box", width: 300, height: 100, layout: "horizontal",
      justifyContent: "space_between",
    });
    insertNode(doc, box, { type: "rectangle", name: "A", width: 50, height: 50 });
    insertNode(doc, box, { type: "rectangle", name: "B", width: 50, height: 50 });
  });
  const box = page.root.children[0];
  assert.equal(box.children[0].x, 0);
  assert.equal(box.children[1].x, 250);
});

test("absolute children are placed by x/y and do not size a fit container", () => {
  const page = build((doc) => {
    const box = insertNode(doc, "page", {
      type: "frame", name: "Box", width: 200, height: "fit_content", layout: "horizontal",
    });
    insertNode(doc, box, { type: "rectangle", name: "Flow", width: 40, height: 40 });
    insertNode(doc, box, {
      type: "rectangle", name: "Floating", width: 30,
      height: 30, x: 120, y: 90, layoutPosition: "absolute",
    });
  });
  const box = page.root.children[0];
  assert.equal(box.height, 40);
  const floating = box.children.find((c) => c.node.name === "Floating");
  assert.equal(floating.x, 120);
  assert.equal(floating.y, 90);
});

test("a fill_container child of a fit_content parent collapses to zero", () => {
  const page = build((doc) => {
    const box = insertNode(doc, "page", {
      type: "frame", name: "Box", width: "fit_content", height: 100, layout: "horizontal",
    });
    insertNode(doc, box, { type: "rectangle", name: "Filler", width: "fill_container", height: 10 });
  });
  assert.equal(page.root.children[0].width, 0);
});

test("fit_content fallbacks apply when nothing counts", () => {
  const page = build((doc) => {
    insertNode(doc, "page", { type: "frame", name: "Box", width: "fit_content(120)", height: "fit_content(60)" });
  });
  assert.equal(page.root.children[0].width, 120);
  assert.equal(page.root.children[0].height, 60);
});

test("text measures, wraps only when textGrowth allows and aligns", () => {
  const page = build((doc) => {
    const box = insertNode(doc, "page", {
      type: "frame", name: "Box", width: 200, height: "fit_content", layout: "vertical", gap: 8,
    });
    insertNode(doc, box, {
      type: "text", name: "Nowrap", content: "This sentence stays on one line",
      fontSize: 16, fill: "#000",
    });
    insertNode(doc, box, {
      type: "text", name: "Wrapped", content: "This sentence wraps inside two hundred pixels",
      fontSize: 16, fill: "#000", textGrowth: "fixed-width", width: "fill_container",
    });
  });
  const box = page.root.children[0];
  const [nowrap, wrapped] = box.children;
  assert.equal(nowrap.width, textWidthOf("This sentence stays on one line"));
  assert.ok(nowrap.width > 200, "auto text ignores the parent width");
  assert.equal(wrapped.width, 200);
  assert.ok(wrapped.height > 16 * 1.21, "wrapped text is taller than one line");
  assert.ok(wrapped.text.lines.length > 1);
});

function textWidthOf(text) {
  return measure({ type: "text", content: text, fontSize: 16 }, {}).width;
}

test("clipping problems are reported for overflowing children", () => {
  const page = build((doc) => {
    const box = insertNode(doc, "page", { type: "frame", name: "Box", width: 100, height: 100 });
    insertNode(doc, box, { type: "rectangle", name: "Big", width: 200, height: 50 });
  });
  const big = findLayoutNode(page.root, page.root.children[0].children[0].node.id);
  assert.equal(page.problems.get(big.node.id), "partially clipped");
});

test("instances lay out from their component and apply overrides", () => {
  const doc = createDocument();
  const card = insertNode(doc, "page", {
    type: "frame", name: "Card", reusable: true, width: 200, height: "fit_content",
    layout: "vertical", padding: 10,
  });
  const label = insertNode(doc, card, { type: "text", content: "Short", fontSize: 16, fill: "#000" });
  const instance = insertNode(doc, "page", { type: "ref", ref: card, x: 0, y: 300, descendants: {} });
  const layout = layoutDocument(doc, { warnings: new Set() });
  const page = layout.pages[0];
  const ln = findLayoutNode(page.root, instance);
  assert.ok(ln, "instance is laid out");
  assert.equal(ln.node.name, "Card");
  updateNode(doc, `${instance}/${label}`, { content: "A much longer label here", fontSize: 16 });
  const relaid = layoutDocument(doc, { warnings: new Set() }).pages[0];
  const grown = findLayoutNode(relaid.root, instance);
  assert.ok(grown.height >= ln.height, "override changes the instance size");
});

test("hidden nodes are skipped everywhere", () => {
  const page = build((doc) => {
    insertNode(doc, "page", { type: "frame", name: "Visible", width: 50, height: 50 });
    insertNode(doc, "page", { type: "frame", name: "Hidden", width: 500, height: 500, enabled: false });
  });
  assert.equal(page.root.children.length, 1);
  assert.equal(page.width, 50);
});

test("FindEmptySpace searches beside existing content", async () => {
  const session = Session.open({});
  const run = createRunner(session);
  const result = await run({
    input: `p=Pages()[0].id; f=Insert(p,{type:"frame",name:"First",width:400,height:300}); Print(JSON.stringify(FindEmptySpace(p,{width:400,height:300,padding:50})))`,
  });
  const spot = JSON.parse(result.text.split("\n")[0]);
  assert.equal(spot.x, 450);
  assert.equal(spot.y, 0);
  assert.equal(spot.parentId, "page");
});
