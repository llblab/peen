import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { polygonPath } from "@divlet/peen/core";
import { Session, iconLicense, meshWorkBudget, pathViewBox, renderGradientPaint, renderMeshPaint, resolveIcon } from "@divlet/peen";

const mesh = () => ({ type: "mesh_gradient", columns: 2, rows: 2, colors: ["#f00", "#00f", "#f00", "#00f"] });
const half = { x: 32, y: 32, width: 64, height: 64 };
const design = (node) => ({ version: "2.26", children: [{ id: "page", type: "page", children: [node] }] });

async function pixels(bytes) {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return (x, y) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
}

test("rounded polygon geometry is shared by the public Core API and SVG rendering", async () => {
  const node = { id: "triangle", type: "polygon", ...half, cornerRadius: 4, polygonCount: 3, fill: "#123456" };
  const expected = polygonPath(64, 64, 3, 4);
  assert.equal((expected.match(/A4 4 /g) ?? []).length, 3);
  assert.doesNotMatch(polygonPath(64, 64, 3), /A/);
  const radii = [...polygonPath(64, 32, 3, 16384).matchAll(/A([^ ]+)/g)].map(([, r]) => +r);
  assert.equal(radii.length, 3);
  assert.ok(radii.every(r => r > 0 && r < 32), "fillets are limited by the adjacent edges");
  assert.throws(() => polygonPath(64, 64, 3, [4, 5]), { code: "unsupported-polygon" });
  assert.throws(() => polygonPath(Number.MIN_VALUE, Number.MIN_VALUE, 3, 1), { code: "unsupported-polygon" });
  const diagnostics = [];
  const render = (value) => Session.from(design(value)).renderNodes([value.id], "svg", { onDiagnostic: issue => diagnostics.push(issue) });
  assert.ok((await render(node)).outputs[0].data.includes(`d="${expected}"`));
  assert.deepEqual(diagnostics, []);
  await render({ ...node, cornerRadius: [4, 5] });
  assert.doesNotMatch((await render({ ...node, width: 5e-7 })).outputs[0].data, /NaN/);
  assert.match(polygonPath(1e-6, 1e-6, 3, 1), /A/);
  assert.deepEqual(diagnostics.map(({ code, nodeId, property }) => [code, nodeId, property]), [
    ["polygon-corner-fallback", "triangle", "cornerRadius"], ["polygon-corner-fallback", "triangle", "cornerRadius"],
  ]);
});

test("path bounds use curve extrema and icon lookup exposes the SVG renderer's packaged glyph", async () => {
  const path = "M0 0 C0 100 100 100 100 0";
  assert.deepEqual(pathViewBox(path), [0, 0, 100, 75]);
  assert.deepEqual(pathViewBox(path, [1, 2, 20, 40]), [1, 2, 20, 40]);
  assert.throws(() => pathViewBox("M0 0 BAD"), { code: "unsupported-path" });
  const icon = { type: "icon", id: "glyph", icon: "arrow-right", library: "lucide", width: 24, height: 24 };
  const glyph = resolveIcon(icon);
  assert.equal(glyph.height, 24);
  assert.equal(resolveIcon({ ...icon, library: "external" }), null);
  assert.match(iconLicense(), /Lucide/);
  assert.ok((await Session.from(design(icon)).renderNodes([icon.id], "svg")).outputs[0].data.includes(glyph.body));
});

test("SVG layers scale horizontal and vertical paths and use the normalized gradient", async () => {
  const gradient = { type: "gradient", rotation: 90, colors: [{ color: "#f00", position: 0 }, { color: "#00f", position: 1 }] };
  const rendered = renderGradientPaint(gradient);
  const definition = rendered.match(/<linearGradient ([^>]+)>/)[1].replace('id="g" ', "");
  const inputs = [
    { id: "h", type: "path", width: 200, height: 8, geometry: "M10 15 L110 15", stroke: "#123456", strokeWidth: 1 },
    { id: "v", type: "path", width: 8, height: 200, geometry: "M15 10 L15 110", stroke: "#123456", strokeWidth: 1 },
    { id: "gradient", type: "rectangle", width: 80, height: 80, fill: gradient },
  ];
  const { outputs } = await Session.from({ version: "2.26", children: inputs }).renderNodes(inputs.map(node => node.id), "svg");
  assert.match(outputs[0].data, /scale\(2 80000\)/);
  assert.match(outputs[1].data, /scale\(80000 2\)/);
  assert.ok(outputs[2].data.includes(definition));
  assert.equal(renderGradientPaint({ ...gradient, enabled: false }), null);
  assert.throws(() => renderGradientPaint({ ...gradient, colors: [] }), { code: "unsupported-gradient" });
});

test("mesh raster keeps the channels and opacity; SVG composites the same image within the shape", async () => {
  const paint = { ...mesh(), opacity: 0.5 };
  const { bytes, width, height } = renderMeshPaint(paint);
  assert.deepEqual([width, height], [128, 128]);
  const pixel = await pixels(bytes);
  assert.ok(pixel(5, 64)[0] > 240 && pixel(122, 64)[2] > 240);
  assert.equal(pixel(64, 64)[3], 128);
  const node = { id: "ellipse", type: "ellipse", ...half, fill: paint };
  const { outputs: [svg], warnings } = await Session.from(design(node)).renderNodes([node.id], "svg");
  assert.equal(warnings.size, 0);
  assert.equal(svg.data.match(/base64,([^\"]+)/)?.[1], Buffer.from(bytes).toString("base64"));
  const rendered = await pixels(Buffer.from(svg.data));
  assert.equal(rendered(0, 0)[3], 0, "ellipse clips its mesh image");
  assert.equal(rendered(32, 32)[3], 128, "opacity is applied once at the center");
});

test("mesh rendering refuses malformed input and cumulatively bounds work; SVG diagnoses fallback", async () => {
  assert.equal(renderMeshPaint({ ...mesh(), enabled: false }), null);
  const invalid = { ...mesh(), colors: ["#f00"] };
  assert.throws(() => renderMeshPaint(invalid), { code: "unsupported-mesh" });
  assert.throws(() => renderMeshPaint({ ...mesh(), colors: ["#f00", , "#f00", "#00f"] }), { code: "unsupported-mesh" });
  assert.throws(() => renderMeshPaint({ ...mesh(), points: [[0, 0], , [0, 1], [1, 1]] }), { code: "unsupported-mesh" });
  const large = { ...mesh(), columns: 8, rows: 8, colors: Array(64).fill("#f00") };
  const shared = meshWorkBudget();
  renderMeshPaint(large, { budget: shared });
  const spent = { ...shared };
  assert.throws(() => renderMeshPaint(large, { budget: shared }), { code: "mesh-limit" });
  assert.deepEqual(shared, spent, "a refused reservation does not consume subsequent layers' budget");
  assert.ok(renderMeshPaint(mesh(), { budget: shared }));
  const budget = meshWorkBudget();
  for (let i = 0; i < 16; i++) renderMeshPaint(mesh(), { budget });
  assert.throws(() => renderMeshPaint(mesh(), { budget }), { code: "mesh-limit" });
  const node = { id: "bad-mesh", type: "rectangle", ...half, fill: invalid };
  const warnings = [];
  const { outputs: [svg] } = await Session.from(design(node)).renderNodes([node.id], "svg", { onDiagnostic: issue => warnings.push(issue) });
  assert.doesNotMatch(svg.data, /data:image/);
  assert.deepEqual(warnings.map(({ code, nodeId }) => [code, nodeId]), [["mesh-gradient-fallback", "bad-mesh"]]);
});
