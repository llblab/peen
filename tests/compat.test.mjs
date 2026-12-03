import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRunner, parseDocument, serializeDocument, Session } from "../src/index.mjs";

// Original, minimal fixtures: no vendor document or asset is needed by this suite.
const legacy = {
  version: "2.8",
  children: [{ type: "frame", id: "canvas", width: 160, height: 100, layout: "none", fill: "#292F3C", children: [
    { type: "rectangle", id: "badge", name: "Badge", x: 6, y: 6, width: 70, height: 26, reusable: true,
      fill: "$paper", stroke: { thickness: 2, align: "inner", fill: "#08090C" } },
    { type: "ref", id: "sample", ref: "badge", x: 80, y: 42 },
    { type: "icon_font", id: "symbol", iconFontName: "sparkle", iconFontFamily: "Unknown", x: 80, y: 8, width: 18, height: 18 },
    { type: "line", id: "divider", x: 8, y: 90, width: 120, height: 0, stroke: { thickness: 1, fill: "#EEE" } },
  ] }],
  variables: { paper: { type: "color", value: "#82DAB4" } },
};

function directory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peen-compat-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a legacy flat canvas round-trips without migration and renders its old stroke fields", async () => {
  const doc = parseDocument(legacy);
  assert.deepEqual(JSON.parse(serializeDocument(doc)), legacy);
  const session = new Session({ doc });
  const result = session.svgFor(session.targets(["canvas"])[0]);
  assert.deepEqual([result.width, result.height], [160, 100]);
  assert.match(result.svg, /rgb\(130,218,180\)/);
  assert.match(result.svg, /stroke-width="2"/);
  assert.match(result.svg, /M0 0 L120 0/);
  const run = createRunner(session);
  await run({ input: `Update('badge',{name:'New badge'})` });
  await assert.rejects(run({ input: `Insert(document,{type:'page',name:'Not representable'})` }), /legacy flat .pen file/);
  const saved = JSON.parse(serializeDocument(session.doc));
  assert.equal(saved.children[0].children[0].name, "New badge");
  assert.equal(saved.version, "2.8");
  assert.equal("__flatCanvas" in saved, false);
});

test("local library components and variables resolve after reopening and remain read-only", async (t) => {
  const dir = directory(t);
  const lib = path.join(dir, "palette.lib.pen");
  const file = path.join(dir, "work.pen");
  fs.writeFileSync(lib, JSON.stringify(legacy));
  const session = Session.open({ outPath: file });
  const { id, nodes } = session.importLibrary(lib);
  assert.deepEqual(nodes, [`${id}:badge`]);
  const run = createRunner(session);
  await assert.rejects(run({ input: `Update('${id}:badge',{name:'No'})` }), /read-only/);
  await run({ input: `Copy('${id}:badge','page',{name:'Library instance'})` });
  assert.throws(() => session.removeLibrary(id), /before removing/);
  await session.save();
  const reopened = Session.open({ inPath: file });
  const result = reopened.svgFor(reopened.targets(["page"])[0]);
  assert.match(result.svg, /rgb\(130,218,180\)/);
  assert.equal(reopened.listLibraries()[0].id, id);
  assert.equal(reopened.doc.children[0].children[0].ref, `${id}:badge`);
  assert.equal(reopened.importWarnings.size, 0);
});

test("missing or out-of-scope library paths report a warning without rewriting the document", (t) => {
  const dir = directory(t);
  const file = path.join(dir, "with-imports.pen");
  const doc = { ...legacy, imports: { outside: "../other.lib.pen", missing: "missing.lib.pen" } };
  fs.writeFileSync(file, JSON.stringify(doc));
  const session = Session.open({ inPath: file });
  assert.equal(session.listLibraries().length, 0);
  assert.equal(session.appState().warnings.length, 2);
  assert.deepEqual(JSON.parse(serializeDocument(session.doc)), doc);
});

test("mixed root layouts and duplicate node ids fail with a clear error", () => {
  assert.throws(() => parseDocument({ children: [{ type: "page" }, { type: "rectangle" }] }), /mixes pages/);
  assert.throws(() => parseDocument({ children: [{ type: "rectangle", id: "duplicate" }, { type: "rectangle", id: "duplicate" }] }), /duplicate node id/);
});
