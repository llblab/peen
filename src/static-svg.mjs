// Import a bounded, passive SVG vocabulary. Only the reconstructed XML goes to a renderer;
// original asset bytes stay available separately for extraction. No resource loader is involved.
import { SaxesParser } from "saxes";

const SVG = "http://www.w3.org/2000/svg";
const XLINK = "http://www.w3.org/1999/xlink";
const words = s => new Set(s.split(/\s+/));
const TAGS = words("svg g defs symbol use path rect circle ellipse line polyline polygon linearGradient radialGradient stop clipPath text tspan title desc metadata");
const TEXT = words("text tspan title desc metadata");
const GRADIENTS = words("linearGradient radialGradient");
const CLIPS = words("clipPath");
const GRAPHICS = words("symbol svg g path rect circle ellipse line polyline polygon text use");
const PAINT = words("fill stroke color stop-color");
const LENGTHS = words("x y x1 x2 y1 y2 width height cx cy r rx ry fx fy fr dx dy offset pathLength opacity fill-opacity stroke-opacity stop-opacity stroke-width stroke-dashoffset stroke-miterlimit font-size letter-spacing");
const KEYWORDS = words("fill-rule clip-rule stroke-linecap stroke-linejoin gradientUnits spreadMethod clipPathUnits vector-effect text-anchor dominant-baseline font-weight font-style display visibility shape-rendering");
const STYLE = words("fill stroke color stop-color opacity fill-opacity stroke-opacity stop-opacity stroke-width stroke-dashoffset stroke-miterlimit stroke-dasharray fill-rule clip-rule clip-path stroke-linecap stroke-linejoin vector-effect font-size font-family font-weight font-style letter-spacing text-anchor dominant-baseline display visibility");
const ID = /^[\w-][\w.:-]{0,127}$/;
const LEN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:px|%)?$/i;
const PAINT_REF = /^url\(\s*(['"]?)#([\w-][\w.:-]{0,127})\1\s*\)$/;
const escape = s => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export const MAX_SVG_BYTES = 1024 * 1024;
const reject = reason => { throw new Error(reason); };

function attribute(node, name, v) {
  if (name === "id" && ID.test(v)) return v;
  if (name === "href") {
    if ((node.tag !== "use" && !GRADIENTS.has(node.tag)) || v[0] !== "#" || !ID.test(v.slice(1))) reject("SVG href must be a local fragment on a use or gradient");
    node.refs.push([v.slice(1), node.tag === "use" ? GRAPHICS : GRADIENTS]);
    return v;
  }
  if (name === "clip-path" || PAINT.has(name)) {
    if (name !== "clip-path" && (/^#[\da-f]{3,8}$/i.test(v) || /^[a-z]+$/i.test(v) || /^(?:rgba?|hsla?)\([\d.%+, /-]+\)$/i.test(v))) return v;
    if (v === "none") return v;
    const ref = PAINT_REF.exec(v);
    if (!ref) reject(`SVG ${name} must be a color or local fragment reference`);
    node.refs.push([ref[2], name === "clip-path" ? CLIPS : GRADIENTS]);
    return `url(#${ref[2]})`;
  }
  if (LENGTHS.has(name) && LEN.test(v)) return v;
  if (KEYWORDS.has(name) && /^[a-z0-9-]+$/i.test(v)) return v;
  if (name === "d" && /^[MmLlHhVvCcSsQqTtAaZz\d\s.eE,+-]*$/.test(v)) return v;
  if (name === "viewBox" || name === "points" || name === "stroke-dasharray") {
    if (name === "stroke-dasharray" && v === "none") return v;
    if (/^[\d.\s,+eE%-]+$/.test(v)) return v;
  }
  if ((name === "transform" || name === "gradientTransform") && /^(?:(?:matrix|translate|scale|rotate|skew[XY])\([\d.,+eE\s-]+\)[\s,]*)+$/.test(v)) return v;
  if (name === "preserveAspectRatio" && /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?: (?:meet|slice))?)$/.test(v)) return v;
  if (name === "font-family" && /^[\p{L}\d _,'"-]{1,160}$/u.test(v)) return v;
  if (name === "xml:space" && /^(?:preserve|default)$/.test(v)) return v;
  reject(`unsupported SVG attribute or value: ${name.slice(0, 64)}`);
}

// Make the intrinsic bitmap handed to an image loader finite, including for viewBox-only assets.
function viewport(attrs) {
  const vb = attrs.get("viewBox")?.split(/[\s,]+/).map(Number);
  if (vb && (vb.length !== 4 || !vb.every(Number.isFinite) || vb[2] <= 0 || vb[3] <= 0)) reject("invalid SVG viewBox");
  const dimension = (name) => {
    const raw = attrs.get(name);
    if (raw === undefined || raw === "100%") return null;
    return Number(raw.replace(/px$/i, ""));
  };
  const w = dimension("width"), h = dimension("height");
  const width = w ?? (h && vb ? h * vb[2] / vb[3] : vb?.[2] ?? 300);
  const height = h ?? (w && vb ? w * vb[3] / vb[2] : vb?.[3] ?? 150);
  if (![width, height].every(n => n > 0 && n <= 4096)) reject("SVG intrinsic dimensions must be positive and at most 4096 px (or use a viewBox)");
  attrs.set("width", String(width));
  attrs.set("height", String(height));
}

function checkGraph(root, ids) {
  const active = new Set(), measured = new Map();
  function visit(node, depth) {
    const known = measured.get(node);
    if (depth + (known?.height ?? 0) > 64 || active.has(node)) reject("SVG references are too deep or cyclic");
    if (known) return known;
    active.add(node);
    const branches = [...node.children];
    for (const [id, types] of node.refs) {
      const target = ids.get(id);
      if (!target || !types.has(target.tag)) reject("SVG local fragment not found or of the wrong type");
      branches.push(target);
    }
    const measure = { cost: 1, height: 0 };
    for (const branch of branches) {
      const child = visit(branch, depth + 1);
      measure.cost += child.cost;
      measure.height = Math.max(measure.height, child.height + 1);
      if (measure.cost > 16384) reject("SVG expanded artwork exceeds the element limit");
    }
    active.delete(node);
    measured.set(node, measure);
    return measure;
  }
  visit(root, 0);
}

export function staticSvg(bytes) {
  if (bytes.byteLength > MAX_SVG_BYTES) reject("SVG artwork exceeds the 1 MiB render limit");
  let xml;
  try { xml = new TextDecoder("utf-8", {fatal: true}).decode(bytes); }
  catch { reject("SVG artwork must be UTF-8 XML"); }
  const parser = new SaxesParser({xmlns: true, position: false});
  const output = [], stack = [], ids = new Map();
  let root, count = 0;
  parser.on("error", () => reject("invalid SVG XML"));
  parser.on("doctype", () => reject("SVG document type declarations are not supported"));
  parser.on("processinginstruction", () => reject("SVG processing instructions are not supported"));
  parser.on("xmldecl", ({ version, encoding }) => {
    if (version !== "1.0" || (encoding && !/^utf-8$/i.test(encoding))) reject("SVG artwork must be UTF-8 XML 1.0");
  });
  parser.on("opentag", ({ local: tag, uri, attributes }) => {
    if ((!root && tag !== "svg") || (uri !== SVG && uri !== "") || !TAGS.has(tag)) reject(`unsupported SVG element: ${tag.slice(0, 64)}`);
    if (++count > 4096 || stack.length >= 48 || Object.keys(attributes).length > 64) reject("SVG artwork exceeds the structural limit");
    const node = { tag, children: [], refs: [] };
    if (stack.length) stack.at(-1).children.push(node);
    else root = node;
    stack.push(node);
    const attrs = new Map();
    let style;
    for (const attr of Object.values(attributes)) {
      if (attr.uri === "http://www.w3.org/2000/xmlns/") continue;
      let name = attr.local;
      if (attr.uri) {
        if (attr.uri === XLINK && name === "href") name = "href";
        else if (attr.name === "xml:space") name = attr.name;
        else reject("unsupported namespaced SVG attribute");
      }
      if (/^(?:version|role|class|focusable|aria-[\w-]+|data-[\w-]+)$/.test(name)) continue;
      if (name === "style") { style = attr.value; continue; }
      attrs.set(name, attribute(node, name, attr.value.trim()));
    }
    if (style) for (const part of style.split(";")) {
      if (!part.trim()) continue;
      const sep = part.indexOf(":"), key = part.slice(0, sep).trim();
      if (sep < 1 || !STYLE.has(key)) reject("unsupported SVG inline style; use simple presentation attributes");
      attrs.set(key, attribute(node, key, part.slice(sep + 1).trim()));
    }
    const id = attrs.get("id");
    if (id && ids.has(id)) reject("duplicate SVG fragment id");
    if (id) ids.set(id, node);
    if (node === root) viewport(attrs);
    const ns = node === root ? ` xmlns="${SVG}" xmlns:xlink="${XLINK}"` : "";
    output.push(`<${tag}${ns}`);
    for (const [key, v] of attrs) output.push(` ${key === "href" ? "xlink:href" : key}="${escape(v)}"`);
    output.push(">");
  });
  const text = s => {
    if (TEXT.has(stack.at(-1)?.tag)) output.push(escape(s));
    else if (s.trim()) reject("unexpected text outside SVG text elements");
  };
  parser.on("text", text);
  parser.on("cdata", text);
  parser.on("closetag", () => output.push(`</${stack.pop().tag}>`));
  parser.write(xml).close();
  checkGraph(root, ids);
  return Buffer.from(output.join(""));
}
