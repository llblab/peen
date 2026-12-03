import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Session } from "../src/session.mjs";
import { createRunner } from "../src/execute.mjs";

function fresh(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peen-exec-"));
  const session = Session.open({ outPath: path.join(dir, "design.pen"), ...options });
  return { session, run: createRunner(session, { allowFiles: true, timeout: 500 }), dir };
}

test("insert, print and the name map come back in the response", async () => {
  const { run } = fresh();
  const result = await run({
    input: `p=Pages()[0].id; hero=Insert(p,{type:"frame",name:"Hero",width:800,height:400}); Print("id", hero.length > 0)`,
  });
  assert.match(result.text, /id true/);
  assert.match(result.text, /Hero = /);
  assert.equal(result.names.length, 1);
  assert.equal(result.names[0].name, "Hero");
});

test("globals persist between calls but locals do not", async () => {
  const { run } = fresh();
  await run({ input: `const localOnly = 1; shared = Insert(Pages()[0].id,{type:"frame",name:"Shared",width:10,height:10})` });
  const second = await run({ input: `Print(typeof shared, typeof localOnly)` });
  assert.match(second.text, /string undefined/);
  await assert.rejects(run({ input: `localOnly` }), /localOnly.? is not defined/);
});

test("a failed snippet rolls the document back", async () => {
  const { session, run } = fresh();
  await run({ input: `Insert(Pages()[0].id,{type:"frame",name:"Kept",width:10,height:10})` });
  await assert.rejects(run({ input: `Insert(Pages()[0].id,{type:"frame",name:"Gone",width:10,height:10}); throw new Error("boom")` }), /boom/);
  const names = session.doc.children[0].children.map((n) => n.name);
  assert.deepEqual(names, ["Kept"]);
});

test("a failed snippet can be patched with edits and its editId", async () => {
  const { run } = fresh();
  let editId;
  try {
    await run({ input: `p=Pages()[0].id; Insert(p,{type:"framee",name:"A",width:100,height:100})` });
    assert.fail("should have failed");
  } catch (error) {
    assert.match(error.message, /\[editId: [a-z0-9]+\]/);
    editId = error.editId;
  }
  const fixed = await run({ editId, edits: [{ find: "framee", replace: "frame" }] });
  assert.match(fixed.text, /A = /);
  assert.equal(fixed.names.length, 1);
});

test("unknown properties warn, unsupported values fail", async () => {
  const { run } = fresh();
  const ok = await run({ input: `Insert(Pages()[0].id,{type:"frame",name:"A",width:10,height:10,glow:true})` });
  assert.match(ok.text, /unknown property "glow"/);
  await assert.rejects(run({ input: `Insert(Pages()[0].id,{type:"frame",name:"B",width:"50%",height:10})` }), /not supported/);
  await assert.rejects(run({ input: `Insert(Pages()[0].id,{type:"frame",name:"C",width:1,height:1,layout:"horizontal",alignItems:"stretch"})` }), /alignItems/);
});

test("Get reads the subtree and honours depth", async () => {
  const { run } = fresh();
  const result = await run({
    input: `
    p=Pages()[0].id
    outer=Insert(p,{type:"frame",name:"Outer",width:100,height:100})
    Insert(outer,{type:"frame",name:"Inner",width:10,height:10})
    Print(JSON.stringify(Get(outer,{depth:0})))
    Print(JSON.stringify(Get(outer,{depth:1}).children[0].name))
    `,
  });
  const [line0, line1] = result.text.split("\n");
  assert.equal(JSON.parse(line0).children[0], "...");
  assert.equal(line1, '"Inner"');
});

test("Get visitors see bounds, depth, page and can skip children", async () => {
  const { run } = fresh();
  const result = await run({
    input: `
    p=Pages()[0].id
    box=Insert(p,{type:"frame",name:"Box",x:0,y:0,width:200,height:100,layout:"vertical"})
    Insert(box,{type:"text",name:"Label",content:"x",fontSize:20,fill:"#000"})
    Get(p,(n,c)=>{ if(c.depth===1) c.skipChildren(); Print(c.depth,n.name??"page",c.bounds.width,c.bounds.height,c.page===p) })
    `,
  });
  const rows = result.text.split("\n").filter((line) => /^\d+ /.test(line));
  assert.match(rows[0], /^0 Page 1 200 100 true$/);
  assert.match(rows[1], /^1 Box 200 100 true$/);
  assert.equal(rows.length, 2, "skipChildren stops the descent");
});

test("elements created earlier in the same call are visible to Get", async () => {
  const { run } = fresh();
  const result = await run({
    input: `p=Pages()[0].id; a=Insert(p,{type:"frame",name:"A",width:10,height:10}); b=Insert(p,{type:"frame",name:"B",width:10,height:10}); Print(Get(p,{depth:1}).children.length)`,
  });
  assert.match(result.text, /^2$/m);
});

test("components: instance overrides, variant switching and delete-as-disable", async () => {
  const { run } = fresh();
  const result = await run({
    input: `
    p=Pages()[0].id
    card=Insert(p,{type:"frame",name:"Card",width:200,height:"fit_content",layout:"vertical",padding:10,reusable:true})
    label=Insert(card,{type:"text",name:"Label",content:"Old",fontSize:16,fill:"#000"})
    inst=Copy(card,p,{name:"Card copy"})
    Update(inst+"/"+label,{content:"New label"})
    Print(Get(inst+"/"+label).content)
    Delete(inst+"/"+label)
    Print(JSON.stringify(Get(inst).descendants))
    `,
  });
  assert.match(result.text, /New label/);
  assert.match(result.text, /"enabled":false/);
});

test("Text inside an instance cannot be inserted into", async () => {
  const { run } = fresh();
  await assert.rejects(run({
    input: `
    p=Pages()[0].id
    card=Insert(p,{type:"frame",name:"Card",width:100,height:100,reusable:true})
    inst=Copy(card,p)
    Insert(inst,{type:"text",content:"nope"})
    `,
  }), /component instance/);
});

test("Export and TakeScreenshot run at the end of the snippet", async () => {
  const { run, dir } = fresh();
  const result = await run({
    input: `
    p=Pages()[0].id
    box=Insert(p,{type:"frame",name:"Box",width:120,height:80,fill:"#7C5CFF"})
    Export([box],"png",${JSON.stringify(path.join(dir, "exports"))})
    TakeScreenshot([box])
    `,
  });
  assert.equal(result.images.length, 1);
  assert.ok(result.images[0].data.length > 100);
  assert.match(result.text, /Exported files:/);
  const file = path.join(dir, "exports", `${result.names.find((n) => n.name === "Box").id}.png`);
  assert.ok(fs.existsSync(file), `expected ${file}`);
});

test("assets are read, written and edited next to the document", async () => {
  const { run, dir } = fresh();
  await run({ input: `WriteAsset("shaders/glow.glsl","float x = 0.5;")` });
  assert.equal(fs.readFileSync(path.join(dir, "shaders", "glow.glsl"), "utf8"), "float x = 0.5;");
  const read = await run({ input: `Print(ReadAsset("shaders/glow.glsl"))` });
  assert.match(read.text, /0\.5/);
  await run({ input: `EditAsset("shaders/glow.glsl",[{find:"0.5",replace:"0.8"}])` });
  assert.equal(fs.readFileSync(path.join(dir, "shaders", "glow.glsl"), "utf8"), "float x = 0.8;");
  await assert.rejects(run({ input: `WriteAsset("../escape.js","x")` }), /inside the document folder/);
  await assert.rejects(run({ input: `ReadAsset("nope.glsl")` }), /not found/);
});

test("Generate explains that there is no image service", async () => {
  const { run } = fresh();
  await assert.rejects(run({ input: `Generate("ai","id","a cat")` }), /no image generation service|does not ship/);
});

test("variables round-trip through SetVariables and GetVariables", async () => {
  const { run } = fresh();
  const result = await run({
    input: `SetVariables({accent:{type:"color",value:"#7C5CFF"}}); Print(JSON.stringify(GetVariables().variables.accent.value))`,
  });
  assert.match(result.text, /"#7C5CFF"/);
});

test("QuickJS has no Node globals and only successful changes are committed", async () => {
  const session = Session.open({});
  const run = createRunner(session);
  const result = await run({ input: `Print(typeof process, typeof require, typeof fetch, typeof __bridge); saved = {n:1}` });
  assert.equal(result.text, "undefined undefined undefined undefined");
  await assert.rejects(run({ input: `saved.n = 2; WriteAsset('x.txt','no')` }), /file tools are disabled/);
  assert.equal((await run({ input: `Print(saved.n)` })).text, "1");
  assert.equal(session.dirty, false);
  await assert.rejects(run({ input: `Export(['page'], 'svg', '/tmp/out')` }), /file tools are disabled/);
});

test("trusted asset API rejects symlinks and hidden paths", async (t) => {
  const { run, dir } = fresh();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const child = path.join(dir, "actual.txt");
  fs.writeFileSync(child, "fixture");
  fs.symlinkSync(child, path.join(dir, "alias.txt"));
  await assert.rejects(run({ input: `ReadAsset('alias.txt')` }), /symbolic links/);
  await assert.rejects(run({ input: `WriteAsset('.hidden.txt','no')` }), /hidden paths/);
});

test("a snippet that times out fails", async () => {
  const { run } = fresh();
  await assert.rejects(run({ input: `while(true){}` }), /timed out|timeout/i);
});
