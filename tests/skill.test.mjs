import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { readSkill } from "../src/tools.mjs";

const bin = fileURLToPath(new URL("../bin/peen.mjs", import.meta.url));

test("bundled skill has discovery metadata and working local reference links", () => {
  const skill = readSkill();
  assert.match(skill, /^---\nname: peen-bootstrap\ndescription: .+/);
  for (const [, ref] of skill.matchAll(/\]\(([^)]+\.md)\)/g)) assert.ok(readSkill(ref).length > 100, ref);
  for (const ref of ["execute.md", "schema.md"]) {
    const standalone = readSkill(ref).trimEnd();
    assert.match(standalone, /^# [^\n]+\n[\s\S]+\n## /);
    assert.equal((standalone.match(/^# /gm) ?? []).length, 1);
    assert.ok(skill.includes(standalone.replace(/^(#+) /gm, "#$1 ")), ref);
  }
  assert.equal(readSkill("pen-schema.md"), readSkill("schema.md"));
  assert.equal(execFileSync(process.execPath, [bin, "skill", "execute.md"], { encoding: "utf8" }), readSkill("execute.md"));
  const skillDir = execFileSync(process.execPath, [bin, "skill", "--path"], { encoding: "utf8" }).trim();
  assert.equal(path.basename(skillDir), "peen-bootstrap");
  assert.equal(fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8"), skill);
});

test("replay the bundled landing-page shell walkthrough", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peen-guide-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const guide = readSkill("guide/landing-page.md");
  const block = /^```bash\n([\s\S]+?)^```/m.exec(guide)[1];
  // Give npx the unpublished project as a local package, not a CLI on PATH.
  const modules = path.join(dir, "node_modules");
  fs.mkdirSync(path.join(modules, ".bin"), { recursive: true });
  fs.mkdirSync(path.join(modules, "@divlet"));
  fs.symlinkSync(path.resolve(path.dirname(bin), ".."), path.join(modules, "@divlet", "peen"));
  fs.symlinkSync("../@divlet/peen/bin/peen.mjs", path.join(modules, ".bin", "peen"));
  const out = execFileSync("bash", ["-c", block], { cwd: dir, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 15000, env: { ...process.env, npm_config_offline: "true", npm_config_cache: path.join(dir, "cache") } });
  assert.doesNotMatch(out, /error:|warnings:/i);
  const [edit, pages, search, render] = out.trim().split("\n").map(JSON.parse);
  assert.match(edit.output, /landing\.pen$/);
  assert.equal(pages.pages.length, 1);
  assert.equal(search.results[0].name, "Landing hero");
  assert.match(render.output, /landing\.png$/);
  const doc = JSON.parse(fs.readFileSync(path.join(dir, "landing.pen"), "utf8"));
  assert.equal(doc.children[0].children[0].name, "Landing hero");
  const { width, height, format } = await sharp(path.join(dir, "landing.png")).metadata();
  assert.deepEqual({ width, height, format }, { width: 960, height: 520, format: "png" });
});
