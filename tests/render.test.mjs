import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Session } from "../src/session.mjs";
import { createRunner } from "../src/execute.mjs";
import { renderPageSvg } from "../src/svg.mjs";
import { estimatePathBBox } from "../src/svg.mjs";

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "peen-render-"));
}

async function scene(input, dir = tmpdir()) {
  const session = Session.open({ outPath: path.join(dir, "design.pen") });
  const run = createRunner(session);
  await run({ input });
  return { session, dir };
}

test("svg renders shapes, text, gradients, shadows and clips", async () => {
  const { session } = await scene(`
    p=Pages()[0].id
    card=Insert(p,{type:"frame",name:"Card",x:0,y:0,width:320,height:200,fill:"#0B0B12",cornerRadius:16,clip:true,
      effect:{type:"shadow",offset:{x:0,y:8},blur:24,color:"#00000066"}})
    Insert(card,{type:"rectangle",name:"Gradient",x:20,y:20,width:120,height:40,cornerRadius:8,
      fill:{type:"gradient",colors:[{color:"#7C5CFF",position:0},{color:"#FF7A18",position:1}]}})
    Insert(card,{type:"ellipse",name:"Dot",x:200,y:20,width:40,height:40,fill:"#F5F5FA",stroke:"#2A2A3A",strokeWidth:2})
    Insert(card,{type:"text",name:"Label",content:"Hello world",x:20,y:80,fontSize:24,fontWeight:"bold",fill:"#FFFFFF"})
    Insert(card,{type:"path",name:"Chevron",x:20,y:140,width:24,height:24,fill:"#FFFFFF",geometry:"M0 0 L12 12 L24 0"})
    Insert(card,{type:"polygon",name:"Triangle",x:60,y:140,width:24,height:24,fill:"#FF7A18",polygonCount:3})
  `);
  const page = session.pages()[0];
  const { svg } = renderPageSvg(page, { resolveAsset: () => null });
  assert.match(svg, /^<svg xmlns/);
  assert.match(svg, /<linearGradient/);
  assert.match(svg, /<feDropShadow/);
  assert.match(svg, /clipPath/);
  assert.match(svg, /<text /);
  assert.match(svg, /font-weight="700"/);
  assert.match(svg, /<path d="M0 0 L12 12 L24 0"/);
  assert.ok(svg.includes("width=\"320\""));
});

test("text wraps into one tspan per line and honours alignment", async () => {
  const { session } = await scene(`
    p=Pages()[0].id
    box=Insert(p,{type:"frame",name:"Box",width:200,height:"fit_content",layout:"vertical"})
    Insert(box,{type:"text",name:"Paragraph",content:"A sentence that has to wrap inside the two hundred pixel box",fontSize:16,fill:"#000",textGrowth:"fixed-width",width:"fill_container",textAlign:"center"})
  `);
  const page = session.pages()[0];
  const { svg } = renderPageSvg(page, { resolveAsset: () => null });
  const tspans = [...svg.matchAll(/<tspan /g)].length;
  assert.ok(tspans >= 3, `expected wrapped lines, got ${tspans}`);
  assert.match(svg, /text-anchor="middle"/);
});

test("image fills are inlined as data URIs from the document folder", async () => {
  const dir = tmpdir();
  fs.mkdirSync(path.join(dir, "images"));
  fs.writeFileSync(path.join(dir, "images", "dot.png"), Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ));
  const { session } = await scene(`
    p=Pages()[0].id
    Insert(p,{type:"rectangle",name:"Photo",x:0,y:0,width:40,height:40,
      fill:{type:"image",url:"./images/dot.png",mode:"cover"}})
  `, dir);
  const page = session.pages()[0];
  const { svg } = renderPageSvg(page, { resolveAsset: (url) => session.resolveAsset(url) });
  assert.match(svg, /<image[^>]+href="data:image\/png;base64,/);
});

test("png, jpeg, webp, svg, pdf and html exports write usable files", async () => {
  const { session, dir } = await scene(`
    p=Pages()[0].id
    box=Insert(p,{type:"frame",name:"Box",x:0,y:0,width:200,height:120,fill:"#7C5CFF",layout:"vertical",padding:16})
    Insert(box,{type:"text",name:"Title",content:"Export",fontSize:20,fill:"#FFFFFF"})
  `);
  const out = path.join(dir, "out");
  for (const format of ["png", "jpeg", "webp", "svg"]) {
    const files = await session.exportNodes(["page"], format, out, { scale: 2, warnings: new Set() });
    assert.equal(files.length, 1);
    const data = fs.readFileSync(files[0]);
    if (format === "png") assert.deepEqual([...data.subarray(1, 4)], [0x50, 0x4e, 0x47]);
    if (format === "jpeg") assert.deepEqual([...data.subarray(0, 2)], [0xff, 0xd8]);
    if (format === "webp") assert.equal(data.subarray(8, 12).toString(), "WEBP");
    if (format === "svg") assert.match(data.toString(), /^<svg/);
  }
  const pdf = await session.exportNodes(["page"], "pdf", path.join(dir, "pdf"), { scale: 2, warnings: new Set() });
  assert.equal(pdf.length, 1);
  assert.equal(fs.readFileSync(pdf[0]).subarray(0, 5).toString(), "%PDF-");
  const html = await session.exportNodes(["page"], "html-css", path.join(dir, "page.html"), { warnings: new Set() });
  const markup = fs.readFileSync(html[0], "utf8");
  assert.match(markup, /<!doctype html>/);
  assert.match(markup, /position:absolute/);
  assert.match(markup, /Export/);
  const tw = await session.exportNodes(["page"], "html-tailwind", path.join(dir, "tw.html"), { warnings: new Set() });
  assert.match(fs.readFileSync(tw[0], "utf8"), /class="absolute/);
});

test("HTML exports blur the backdrop of glass panels, not their content", async () => {
  const { session, dir } = await scene(`
    p=Pages()[0].id
    Insert(p,{type:"rectangle",width:100,height:100,fill:"#f00"})
    panel=Insert(p,{type:"frame",name:"Glass",x:40,y:20,width:50,height:50,cornerRadius:8,
      fill:"#ffffff55",effect:[{type:"background_blur",radius:80,enabled:false},{type:"background_blur",radius:12}]})
    Insert(panel,{type:"text",content:"Sharp text",fill:"#fff",fontSize:14,effect:{type:"background_blur",radius:0}})
  `);
  for (const format of ["html-css", "html-tailwind"]) {
    const [file] = await session.exportNodes(["page"], format, path.join(dir, `${format}.html`));
    const html = fs.readFileSync(file, "utf8");
    assert.match(html, /data-name="Glass"[^>]*[";]backdrop-filter:blur\(12px\)/);
    assert.equal(html.match(/backdrop-filter:/g)?.length, 1);
    const label = html.match(/<div[^>]*>Sharp text<\/div>/)?.[0];
    assert.match(label, /color:rgb\(255,255,255\)|text-\[rgb\(255,255,255\)\]/);
    assert.match(label, /font-size:14px|text-\[14px\]/);
  }
});

test("exporting a single node uses the node box", async () => {
  const { session, dir } = await scene(`
    p=Pages()[0].id
    box=Insert(p,{type:"frame",name:"Box",x:100,y:50,width:200,height:120,fill:"#7C5CFF"})
  `);
  const box = session.doc.children[0].children[0].id;
  const files = await session.exportNodes([box], "png", path.join(dir, "node"), { scale: 1, warnings: new Set() });
  const meta = await import("sharp").then((m) => m.default(files[0]).metadata());
  assert.equal(meta.width, 200);
  assert.equal(meta.height, 120);
});

test("screenshots return png buffers per node", async () => {
  const { session } = await scene(`
    p=Pages()[0].id
    a=Insert(p,{type:"frame",name:"A",width:80,height:40,fill:"#fff"})
    b=Insert(p,{type:"frame",name:"B",x:120,y:0,width:80,height:40,fill:"#000"})
  `);
  const shots = await session.screenshot(["page"]);
  assert.equal(shots.length, 1);
  assert.deepEqual([...shots[0].png.subarray(1, 4)], [0x50, 0x4e, 0x47]);
});

test("unsupported paints warn instead of crashing the render", async () => {
  const { session } = await scene(`
    p=Pages()[0].id
    box=Insert(p,{type:"frame",name:"Box",width:100,height:100,
      fill:{type:"shader",url:"x.glsl"},
      effect:[{type:"background_blur",radius:10},{type:"blur",radius:4}]})
  `);
  const warnings = new Set();
  const page = session.pages()[0];
  renderPageSvg(page, { resolveAsset: () => null, warnings });
  assert.ok([...warnings].some((w) => /shader fill/.test(w)));
  assert.ok([...warnings].some((w) => /background_blur/.test(w)));
});

test("per-side strokes draw four edges", async () => {
  const { session } = await scene(`
    p=Pages()[0].id
    Insert(p,{type:"frame",name:"Box",width:100,height:100,fill:"#fff",
      stroke:"#000",strokeWidth:{top:2,right:4,bottom:6,left:8}})
  `);
  const { svg } = renderPageSvg(session.pages()[0], { resolveAsset: () => null });
  const strokes = [...svg.matchAll(/stroke-width="/g)].length;
  assert.equal(strokes, 4);
});

test("path bounding boxes are estimated from geometry", () => {
  assert.deepEqual(estimatePathBBox("M0 0 L10 0 L10 20 Z"), [0, 0, 10, 20]);
  assert.equal(estimatePathBBox("Z"), null);
});

test("empty pages export with a warning rather than a broken file", async () => {
  const { session, dir } = await scene(`p=Pages()[0].id`);
  const warnings = new Set();
  await assert.rejects(
    session.exportNodes(["page"], "png", path.join(dir, "empty"), { warnings }),
    /nothing|no rendered content|empty/,
  );
});
