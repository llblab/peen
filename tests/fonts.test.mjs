import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const fonts = fileURLToPath(new URL("../src/fonts/", import.meta.url));
const raster = new URL("../src/raster.mjs", import.meta.url).href;
const sample = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="64"><g font-family="Liberation Sans, sans-serif" font-size="48"><text x="5" y="50">X</text><text x="69" y="50">O</text></g></svg>`;

// Separate processes: Fontconfig caches its first configuration. Do not let a
// previous test's loaded faces or native font map make a fontless run look good.
function render(dir, name, overrides = {}) {
  const env = {...process.env, HOME: dir, XDG_CONFIG_HOME: dir, XDG_DATA_HOME: dir, XDG_CACHE_HOME: dir};
  for (const key of ["FONTCONFIG_FILE", "FONTCONFIG_PATH", "FONTCONFIG_SYSROOT"]) delete env[key];
  const file = path.join(dir, name + ".png");
  const code = `import fs from 'node:fs'; import {rasterize} from ${JSON.stringify(raster)};
    fs.writeFileSync(process.argv[1], await rasterize(${JSON.stringify(sample)}, 'png'));
    console.log(JSON.stringify(process.env.FONTCONFIG_FILE ?? null));`;
  const config = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", code, file], {env: {...env, ...overrides}, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]}));
  return {file, config};
}

async function checkGlyphs(file) {
  const {data, info} = await sharp(file).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  const ink = (x, y) => data[(y * info.width + x) * 4 + 3] > 127;
  for (const [left, letter] of [[0, "X"], [64, "O"]]) {
    let x0 = left + 64, x1 = left - 1, y0 = 64, y1 = -1;
    for (let y = 0; y < 64; y++) for (let x = left; x < left + 64; x++) if (ink(x, y)) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    assert.ok(x1 - x0 > 10 && y1 - y0 > 20, `missing ${letter}`);
    assert.equal(ink(Math.round((x0+x1)/2), Math.round((y0+y1)/2)), letter === "X", `expected ${letter === "X" ? "crossing" : "hole"} in ${letter}, not a missing-glyph box`);
  }
  return data;
}

const temp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peen-font-"));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return dir;
};
test("default Linux raster draws two real, repeatable glyphs (also runs in a fontless image)", {skip: process.platform !== "linux"}, async t => {
  const dir = temp(t);
  fs.mkdirSync(path.join(dir, "fontconfig", "conf.d"), {recursive: true}); // an empty directory is not a configuration
  const pixels = await checkGlyphs(render(dir, "first").file);
  assert.deepEqual(await checkGlyphs(render(dir, "again").file), pixels);
});

test("explicit Linux Fontconfig file and search path both take precedence", {skip: process.platform !== "linux"}, async t => {
  const dir = temp(t), config = path.join(dir, "fonts.conf");
  fs.symlinkSync(fonts, path.join(dir, "faces"), "dir");
  fs.writeFileSync(config, '<fontconfig><dir prefix="relative">faces</dir><cachedir prefix="xdg">fontconfig</cachedir></fontconfig>');
  const byFile = render(dir, "by-file", {FONTCONFIG_FILE: config});
  const byPath = render(dir, "by-path", {FONTCONFIG_PATH: dir});
  assert.equal(byFile.config, config);
  assert.equal(byPath.config, null);
  assert.deepEqual(await checkGlyphs(byFile.file), await checkGlyphs(byPath.file));
});
