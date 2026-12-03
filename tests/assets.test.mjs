import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const bin = fileURLToPath(new URL("../bin/peen.mjs", import.meta.url));
const cli = (...args) => spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", timeout: 5000 });
function result(run) { assert.equal(run.status, 0, run.stderr); return JSON.parse(run.stdout); }

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peen-assets-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, "sample.pen");
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#de371d" } }).png().toBuffer();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="red"/></svg>';
  fs.writeFileSync(path.join(dir, "photo.png"), png);
  fs.writeFileSync(path.join(dir, "art.svg"), svg);
  const layer = (id, url) => ({ type: "rectangle", id, width: 24, height: 24, fill: { type: "image", url } });
  const doc = {
    version: "2.26", variables: { accent: { type: "color", value: "#14c871" } }, children: [{ type: "page", id: "p", children: [
      { type: "frame", id: "board", width: 240, height: 60, layout: "horizontal", children: [
        { type: "icon", id: "check", library: "lucide", icon: "check", fill: "$accent", width: 24, height: 24 },
        { type: "icon_font", id: "legacy", iconFontFamily: "lucide", iconFontName: "search", width: 24, height: 24 },
        layer("picture", "./photo.png"), layer("other-use", "photo.png"), layer("vector", "art.svg"),
        layer("embedded", `data:image/png;base64,${png.toString("base64")}`),
        layer("remote", "https://example.invalid/p.png?secret=not-for-output"),
        layer("unlinked", "missing.png"),
      ] },
    ] }],
  };
  const source = JSON.stringify(doc);
  fs.writeFileSync(input, source);
  return { dir, input, png, svg, source };
}

test("Lucide nodes render with real geometry and their resolved paint, including legacy icons", async (t) => {
  const { dir, input } = await fixture(t);
  const svgFile = path.join(dir, "check.svg");
  const pngFile = path.join(dir, "check.png");
  const legacy = path.join(dir, "legacy.svg");
  assert.deepEqual(result(cli("render", input, "--id", "check", "--out", svgFile)).warnings, []);
  assert.deepEqual(result(cli("render", input, "--id", "legacy", "--out", legacy)).warnings, []);
  assert.match(fs.readFileSync(svgFile, "utf8"), /stroke="rgb\(20,200,113\)"/);
  assert.match(fs.readFileSync(legacy, "utf8"), /<circle\b/);
  assert.doesNotMatch(fs.readFileSync(svgFile, "utf8"), /fill="#f2f2f5"/);
  result(cli("render", input, "--id", "check", "--out", pngFile));
  const { data, info } = await sharp(pngFile).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [24, 24, 4]);
  let matches = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] === 20 && data[i + 1] === 200 && data[i + 2] === 113 && data[i + 3] === 255) matches++;
  assert.ok(matches > 5, "the actual raster includes the authored green strokes");
  assert.equal(data[3], 0, "the icon does not paint a square background");
});

test("assets deduplicates references and exports source bytes and standalone icons without overwriting", async (t) => {
  const { dir, input, png, svg, source } = await fixture(t);
  const peek = result(cli("assets", input, "--id", "board", "--limit", "2"));
  assert.equal(peek.nextOffset, 2);
  const dest = path.join(dir, "export");
  const run = cli("assets", input, "--id", "board", "--out", dest);
  const { assets, exported } = result(run);
  assert.doesNotMatch(run.stdout, /data:image|secret=not-for-output/);
  assert.equal(assets.length, 7);
  const bySource = Object.fromEntries(assets.map((a) => [a.source, a]));
  const where = Object.fromEntries(exported.map((f) => [f.key, f.output]));
  assert.deepEqual(bySource["photo.png"].usedBy, ["picture", "other-use"]);
  assert.deepEqual(fs.readFileSync(where[bySource["photo.png"].key]), png);
  assert.deepEqual(fs.readFileSync(where[bySource["embedded image"].key]), png);
  assert.equal(fs.readFileSync(where[bySource["art.svg"].key], "utf8"), svg);
  assert.equal(bySource["art.svg"].renderable, true);
  assert.match(fs.readFileSync(where[bySource["lucide/check"].key], "utf8"), /Lucide Icons and Contributors[\s\S]+stroke="currentColor"/);
  assert.equal(bySource["external image URL"].status, "unsupported");
  assert.equal(bySource["missing.png"].status, "missing");
  assert.equal(exported.length, 5);
  assert.match(cli("assets", input, "--out", dest).stderr, /already exists/);
  const one = result(cli("assets", input, "--key", bySource["photo.png"].key, "--out", path.join(dir, "one")));
  assert.equal(one.exported.length, 1);
  assert.equal(fs.readFileSync(input, "utf8"), source);
});
