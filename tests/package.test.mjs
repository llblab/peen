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
  const npm = process.env.npm_execpath;
  const runNpm = (cwd, ...args) => execFileSync(npm ? process.execPath : "npm", npm ? [npm, ...args] : args,
    { cwd, encoding: "utf8", timeout: 30_000 });
  const [packed] = JSON.parse(runNpm(cwd, "pack", "--json", "--offline", "--ignore-scripts", "--pack-destination", dir));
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

  await t.test("installed package serves a typed external consumer and a platform-neutral core", () => {
    const consumer = path.join(dir, "consumer");
    fs.mkdirSync(consumer);
    fs.cpSync(path.join(cwd, "tests", "consumer"), consumer, { recursive: true });
    // A file with the same name must not satisfy a memory-only session without an explicit reader.
    fs.writeFileSync(path.join(consumer, "hero.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
    // Reuse pinned runtime tarballs. A clean `npm ci` cache has no registry metadata for an unpinned install.
    const spec = `file:../${packed.filename}`;
    const project = { name: "peen-api-consumer", version: "1.0.0", private: true, dependencies: { [packed.name]: spec } };
    const lock = JSON.parse(fs.readFileSync(path.join(cwd, "package-lock.json"), "utf8"));
    const packages = Object.fromEntries(Object.entries(lock.packages).filter(([key, value]) => key && !value.dev));
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    packages[""] = project;
    packages[`node_modules/${packed.name}`] = { version: packed.version, resolved: spec, integrity: packed.integrity,
      dependencies: manifest.dependencies, bin: manifest.bin, engines: manifest.engines };
    fs.writeFileSync(path.join(consumer, "package.json"), JSON.stringify(project));
    fs.writeFileSync(path.join(consumer, "package-lock.json"), JSON.stringify({
      name: project.name, version: project.version, lockfileVersion: lock.lockfileVersion, requires: true, packages,
    }));
    runNpm(consumer, "ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund");
    const node = (...args) => execFileSync(process.execPath, args, { cwd: consumer, encoding: "utf8", timeout: 15_000 });
    node(path.join(cwd, "node_modules/typescript/bin/tsc"), "--strict", "--target", "es2022", "--module", "nodenext", "consumer.mts");
    node("consumer.mjs");
    node("--experimental-vm-modules", "portable.mjs");
    const guide = fs.readFileSync(path.join(root, "docs/api.md"), "utf8");
    fs.writeFileSync(path.join(consumer, "guide.mjs"), [...guide.matchAll(/```js\n([\s\S]*?)```/g)].map(([, block]) => block).join("\n"));
    assert.match(node("guide.mjs"), /^page\n\{ x: 20, y: 30, width: 320, height: 96 \}\n\d+ \[\]/);
    assert.equal(node("--input-type=module", "-e", 'import { main } from "@divlet/peen"; await main(["--version"]);').trim(), packed.version);
    assert.equal(node("node_modules/@divlet/peen/bin/peen.mjs", "--version").trim(), packed.version);
  });
});
