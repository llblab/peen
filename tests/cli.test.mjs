import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const bin = fileURLToPath(new URL("../bin/peen.mjs", import.meta.url));
const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const cli = (...args) => spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", timeout: 5000 });
function data(result) { assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout); }
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peen-cli-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "store.pen");
  fs.writeFileSync(file, JSON.stringify({ version: "2.26", children: [
    { id: "desktop", type: "page", name: "Desktop", children: [
      { id: "checkout", type: "frame", name: "Checkout", x: 12, width: 160, height: 100, layout: "vertical", padding: 10, reusable: true, fill: "#385", children: [
        { id: "title", type: "text", name: "Checkout title", content: "Pay safely", fill: "#fff" },
      ] },
      { id: "instance", type: "ref", name: "Another checkout", ref: "checkout", x: 200, descendants: { title: { content: "Review order" } } },
      ...Array.from({ length: 150 }, (_, i) => ({ id: `r${i}`, type: "rectangle", name: "Row", width: 2, height: 2 })),
    ] },
    { id: "mobile", type: "page", name: "Mobile", children: [{ id: "m1", type: "frame", name: "Checkout", width: 100, height: 80 }] },
  ] }));
  return { dir, file };
}

test("peen is discoverable without legacy transports or provider commands", () => {
  assert.equal(pkg.name, "@divlet/peen");
  assert.deepEqual(pkg.bin, { peen: "bin/peen.mjs" });
  assert.equal(cli("--version").stdout.trim(), pkg.version);
  for (const command of ["pages", "search", "get", "render", "edit", "skill"]) assert.match(cli("--help").stdout, new RegExp(`peen ${command} `));
  for (const command of ["mcp", "login", "interactive"]) assert.match(cli(command).stderr, /unknown command/);
});

test("scoped search pages results and returns paths without document payloads", (t) => {
  const { file } = fixture(t);
  assert.deepEqual(data(cli("pages", file)).pages.map((p) => p.id), ["desktop", "mobile"]);
  const result = data(cli("search", file, "--name", "CHECKOUT", "--page", "desktop", "--type", "frame"));
  assert.deepEqual(result.results.map((n) => n.path), [["desktop", "checkout"]]);
  const first = data(cli("search", file, "--type", "rectangle", "--limit", "10"));
  assert.equal(first.total, 150);
  assert.equal(first.results.length, 10);
  assert.equal(first.nextOffset, 10);
  assert.equal(data(cli("search", file, "--type", "rectangle", "--offset", String(first.nextOffset))).results[0].id, "r10");
  assert.deepEqual(data(cli("search", file, "--name", "No such layer")).results, []);
  assert.equal(cli("search", file, "--limit", "1000").status, 1);
});

test("ID queries include authored layout, actual bounds and bounded children", (t) => {
  const { file } = fixture(t);
  const { node, ancestors, truncated } = data(cli("get", file, "--id", "checkout", "--depth", "0"));
  assert.equal(node.props.layout, "vertical");
  assert.deepEqual(node.bounds, { x: 12, y: 0, width: 160, height: 100 });
  assert.equal(ancestors[0].id, "desktop");
  assert.equal(truncated, true);
  assert.equal(node.omittedChildren, 1);
  assert.equal(data(cli("get", file, "--id", "desktop", "--limit", "4")).node.children.length, 3);
  const inst = data(cli("get", file, "--id", "instance", "--instances")).node.children[0];
  assert.equal(inst.id, "instance/title");
  assert.equal(inst.props.content, "Review order");
  assert.ok(inst.bounds.x > node.bounds.x);
  assert.equal(data(cli("get", file, "--id", inst.id)).node.props.content, "Review order");
  const bad = cli("get", file, "--id", "missing");
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /node not found/);
});

test("a layer keeps its page bounds and renders without expanding unrelated branches", (t) => {
  const { dir, file } = fixture(t);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const page = doc.children[0];
  const unrelated = { id: "many-rows", type: "frame", reusable: true, children: page.children.splice(2) };
  page.children[0].children.push({ id: "check", type: "icon", library: "lucide", icon: "check", width: 16, height: 16 });
  page.children.unshift(unrelated, ...Array.from({ length: 70 }, (_, i) => ({
    id: `list-${i}`, type: "ref", ref: unrelated.id,
  })));
  fs.writeFileSync(file, JSON.stringify(doc));
  const result = data(cli("get", file, "--id", "title"));
  assert.equal(result.pageId, "desktop");
  assert.equal(result.node.bounds.x, 22);
  assert.equal(result.node.bounds.y, 10);
  const image = path.join(dir, "checkout.svg");
  data(cli("render", file, "--id", "checkout", "--out", image));
  assert.match(fs.readFileSync(image, "utf8"), /Pay safely/);
  assert.deepEqual(data(cli("assets", file, "--id", "checkout")).assets.map((asset) => asset.source), ["lucide/check"]);
  assert.match(cli("render", file, "--id", page.id, "--out", path.join(dir, "desktop.svg")).stderr,
    /expanded document limit/);
});

test("nested overrides agree in get and render without changing sibling instances", (t) => {
  const { dir, file } = fixture(t);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  doc.children[0].children.push(
    { id: "dialog", type: "frame", reusable: true, layout: "vertical", children: [
      { id: "heading", type: "ref", ref: "checkout", descendants: { title: { content: "Check order", fontSize: 24 } } },
      { id: "summary", type: "ref", ref: "checkout", descendants: { title: { content: "Order summary" } } },
      { id: "badge", type: "ref", ref: "checkout" },
    ] },
    { id: "dialog-instance", type: "ref", ref: "dialog", descendants: {
      "heading/title": { content: "Approve order" },
      "summary/title": { enabled: false },
      "badge/title": { type: "text", content: "Ready", fill: "#fff" },
    } },
  );
  fs.writeFileSync(file, JSON.stringify(doc));
  const result = data(cli("get", file, "--id", "dialog-instance/heading/title"));
  assert.equal(result.node.props.content, "Approve order");
  assert.equal(result.node.props.fontSize, 24);
  assert.notEqual(result.node.bounds, null);
  assert.equal(data(cli("get", file, "--id", "dialog-instance/summary/title")).node.bounds, null);
  const tree = data(cli("get", file, "--id", "dialog-instance", "--instances", "--depth", "2")).node;
  assert.equal(tree.children[0].children[0].props.content, "Approve order");
  assert.equal(tree.children[1].childCount, 0);
  assert.equal(tree.children[2].children[0].id, "dialog-instance/badge/title");
  const image = path.join(dir, "dialog.svg");
  data(cli("render", file, "--id", "dialog-instance", "--out", image));
  const svg = fs.readFileSync(image, "utf8");
  assert.match(svg, /Approve order/);
  assert.match(svg, /Ready/);
  assert.doesNotMatch(svg, /Check order|Order summary|Pay safely/);
  assert.equal(data(cli("get", file, "--id", "heading/title")).node.props.content, "Check order");
});

test("render and edit use explicit new destinations and preserve the input", async (t) => {
  const { dir, file } = fixture(t);
  const original = fs.readFileSync(file, "utf8");
  const image = path.join(dir, "checkout.png");
  assert.equal(data(cli("render", file, "--id", "checkout", "--out", image)).output, image);
  const { width, height } = await sharp(image).metadata();
  assert.deepEqual([width, height], [160, 100]);
  const script = path.join(dir, "change.js");
  const revised = path.join(dir, "revised.pen");
  fs.writeFileSync(script, `Update('title',{content:'Pay securely'}); throw new Error('cancel')`);
  assert.equal(cli("edit", file, "--script", script, "--out", revised).status, 1);
  assert.ok(!fs.existsSync(revised));
  fs.writeFileSync(script, `Update('title',{content:'Pay securely'})`);
  assert.equal(data(cli("edit", file, "--script", script, "--out", revised)).output, revised);
  assert.equal(data(cli("get", revised, "--id", "title")).node.props.content, "Pay securely");
  assert.match(cli("edit", file, "--script", script, "--out", revised).stderr, /already exists/);
  assert.match(cli("edit", file, "--script", script, "--out", file).stderr, /already exists/);
  assert.equal(fs.readFileSync(file, "utf8"), original);
});
