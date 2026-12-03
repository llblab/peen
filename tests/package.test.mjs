import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

// Test what npm actually packs. Source-tree link checks alone cannot catch dropped resources.
test("tarball ships one portable bootstrap skill, documentation assets and license notices", async (t) => {
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peen-pack-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const argv = ["pack", "--json", "--offline", "--ignore-scripts", "--pack-destination", dir];
  const npm = process.env.npm_execpath;
  const [packed] = JSON.parse(execFileSync(npm ? process.execPath : "npm", npm ? [npm, ...argv] : argv, { cwd, encoding: "utf8" }));
  const paths = packed.files.map(({ path }) => path);
  assert.deepEqual(paths.filter((p) => p.endsWith("/SKILL.md")), ["skills/peen-bootstrap/SKILL.md"]);
  execFileSync("tar", ["-xzf", path.join(dir, packed.filename), "-C", dir]);
  const root = path.join(dir, "package");
  const runtime = await import(pathToFileURL(path.join(root, "src", "tools.mjs")).href);
  assert.equal(runtime.skillDirectory, path.join(root, "skills", "peen-bootstrap"));
  assert.match(runtime.readSkill(), /^---\nname: peen-bootstrap\n/);
  assert.match(fs.readFileSync(path.join(root, "LICENSE"), "utf8"), /MIT License/);
  assert.match(fs.readFileSync(path.join(root, "src/licenses/lucide.txt"), "utf8"), /Lucide Icons and Contributors/);
  assert.ok(paths.includes("src/fonts/fonts.conf"));
  const face = fs.readFileSync(path.join(root, "src/fonts/LiberationSans-Regular.ttf"));
  assert.equal(face.readUInt32BE(0), 0x00010000, "packed fallback must be TrueType");
  const ofl = fs.readFileSync(path.join(root, "src/fonts/OFL.txt"), "utf8");
  assert.match(ofl, /Copyright \(c\) 2012 Red Hat, Inc\./i);
  assert.match(ofl, /SIL OPEN FONT LICENSE Version 1\.1/);
  for (const md of paths.filter((p) => p.endsWith(".md"))) {
    const text = fs.readFileSync(path.join(root, md), "utf8");
    for (const [, rel] of text.matchAll(/\]\(([^\s)]+)\)/g)) {
      if (rel.startsWith("#") || /^[a-z]+:/i.test(rel)) continue;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(md), rel.split("#")[0]));
      assert.ok(paths.includes(target), `broken link in tarball: ${md} -> ${rel}`);
      if (md.startsWith("skills/")) assert.ok(target.startsWith("skills/peen-bootstrap/"), `skill not portable: ${md} -> ${rel}`);
    }
  }
});
