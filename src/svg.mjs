// SVG renderer for laid-out pages.
import { parseColor, toCssColor } from "./color.mjs";
import { resolveFillImage } from "./media.mjs";
import { PenError, reportWarning } from "./diagnostics.mjs";
import { polygonPath as roundedPolygonPath } from "./polygon.mjs";
import { meshWorkBudget, renderMeshPaint } from "./mesh.mjs";
import { normalizeWeight, familyScale } from "./metrics.mjs";
import { resolveIcon, inkForIcon, iconLicenseMetadata } from "./icons.mjs";

const esc = (s) => String(s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "\uFFFD").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const f = (n) => {
  const v = Math.round(Number(n) * 100) / 100;
  return Number.isFinite(v) ? String(v) : "0";
};

export function renderPageSvg(page, options = {}) {
  const warnings = options.warnings ?? new Set();
  const ctx = {
    defs: [],
    clipCounter: 0,
    gradientCounter: 0,
    filterCounter: 0,
    meshBudget: meshWorkBudget(),
    warnings,
    onDiagnostic: options.onDiagnostic,
    resolveAsset: options.resolveAsset ?? (() => null),
  };
  const body = [];
  for (const child of page.root.children ?? []) emitNode(child, body, ctx);
  const width = Math.max(1, Math.ceil(page.width));
  const height = Math.max(1, Math.ceil(page.height));
  const scale = options.scale ?? 1;
  const defs = ctx.defs.length ? `<defs>${ctx.defs.join("")}</defs>` : "";
  const notice = ctx.usesLucide ? iconLicenseMetadata() : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${f(width * scale)}" height="${f(height * scale)}" viewBox="0 0 ${f(width)} ${f(height)}">${notice}${defs}${body.join("")}</svg>`;
  return { svg, width, height, warnings };
}

function emitNode(ln, out, ctx) {
  const node = ln.node;
  if (!node) return;
  const transforms = [`translate(${f(ln.x)} ${f(ln.y)})`];
  const rotation = Number(node.rotation);
  if (Number.isFinite(rotation) && rotation !== 0) transforms.push(`rotate(${f(-rotation)} 0 0)`);
  if (node.flipX || node.flipY) {
    transforms.push(`translate(${node.flipX ? f(ln.width) : 0} ${node.flipY ? f(ln.height) : 0}) scale(${node.flipX ? -1 : 1} ${node.flipY ? -1 : 1})`);
  }
  const attrs = [`transform="${transforms.join(" ")}"`];
  const opacity = Number(node.opacity);
  if (Number.isFinite(opacity) && opacity !== 1) attrs.push(`opacity="${f(Math.max(0, opacity))}"`);
  const filters = buildFilters(node, ctx);
  if (filters) attrs.push(`filter="url(#${filters})"`);

  out.push(`<g ${attrs.join(" ")}>`);

  const shape = shapeFor(node, ln, ctx);
  const interior = [];
  if (node.type === "text") {
    emitText(node, ln, interior, ctx);
  } else if (node.type === "note") {
    emitNote(node, ln, interior, ctx);
  } else if (node.type === "icon") {
    const icon = resolveIcon(node);
    if (icon) {
      ctx.usesLucide = true;
      const ink = inkForIcon(node);
      const body = ink === "currentColor" ? icon.body : icon.body.replaceAll("currentColor", ink);
      interior.push(`<svg width="${f(ln.width)}" height="${f(ln.height)}" viewBox="0 0 ${icon.width} ${icon.height}">${body}</svg>`);
    } else {
      reportWarning(ctx, "unsupported-icon", `icon "${node.icon ?? "?"}" (library "${node.library ?? "?"}") is not supported; drawn as a placeholder`, { nodeId: node.id });
      interior.push(`<path d="${roundRect(ln.width, ln.height, 6)}" fill="#f2f2f5" stroke="#b9b9c6" stroke-width="1.5" stroke-dasharray="4 4"/>`);
    }
  } else if (node.type === "browser") {
    reportWarning(ctx, "browser-placeholder", `browser node ${node.id} renders as a static placeholder`, { nodeId: node.id });
    interior.push(`<path d="${roundRect(ln.width, ln.height, 8)}" fill="#f6f6f9" stroke="#c9c9d2" stroke-width="1"/>`);
    interior.push(`<text x="12" y="24" font-family="Inter, sans-serif" font-size="12" fill="#6b6b7b">${esc(node.url ?? "browser")}</text>`);
  } else if (node.type === "script") {
    reportWarning(ctx, "script-placeholder", `script node ${node.id} renders as a placeholder (scripts are not executed)`, { nodeId: node.id });
    interior.push(`<path d="${roundRect(ln.width, ln.height, 8)}" fill="#f8f5ff" stroke="#c9bdf5" stroke-width="1"/>`);
    interior.push(`<text x="12" y="24" font-family="Inter, sans-serif" font-size="12" fill="#6b5ba8">${esc(node.scriptUri ?? "script")}</text>`);
  } else {
    emitFills(node, shape, ln, interior, ctx);
    emitStroke(node, shape, ln, interior, ctx);
  }

  const clipId = node.clip && ln.width > 0 && ln.height > 0 ? clipFor(shape, ln, ctx) : null;
  if (clipId) out.push(`<g clip-path="url(#${clipId})">`);
  out.push(...interior);
  const childOut = [];
  for (const child of ln.children ?? []) emitNode(child, childOut, ctx);
  out.push(...childOut);
  if (clipId) out.push("</g>");
  out.push("</g>");
}

function clipFor(shape, ln, ctx) {
  const id = `clip${++ctx.clipCounter}`;
  ctx.defs.push(`<clipPath id="${id}"><path d="${shape.d}"${shape.transform ? ` transform="${shape.transform}"` : ""}/></clipPath>`);
  return id;
}

// ------------------------------------------------------------------ geometry

function shapeFor(node, ln, ctx) {
  const w = Math.max(0, ln.width);
  const h = Math.max(0, ln.height);
  switch (node.type) {
    case "ellipse":
      return { d: ellipsePath(w, h, node), transform: null };
    case "polygon":
      return { d: polygonPath(w, h, node, ctx), transform: null };
    case "line":
      return { d: `M0 0 L${f(w)} ${f(h)}`, transform: null };
    case "path":
      if (node.geometry) return pathShape(node, ln, ctx);
      return { d: roundRect(w, h, 0, node), transform: null };
    default:
      return { d: roundRect(w, h, 0, node), transform: null };
  }
}

function cornerRadii(node) {
  const r = node.cornerRadius;
  if (r == null) return [0, 0, 0, 0];
  if (Array.isArray(r)) {
    if (r.length === 4) return r.map((v) => Math.max(0, Number(v) || 0));
    if (r.length === 1) {
      const v = Math.max(0, Number(r[0]) || 0);
      return [v, v, v, v];
    }
    return [0, 0, 0, 0];
  }
  const v = Number(r);
  if (!Number.isFinite(v)) return [0, 0, 0, 0];
  return [v, v, v, v];
}

export function roundRect(w, h, radius, node) {
  const [tl, tr, br, bl] = node ? cornerRadii(node) : [radius, radius, radius, radius];
  const max = Math.min(w, h) / 2;
  const [a, b, c, d] = [tl, tr, br, bl].map((v) => Math.min(v, max));
  if ([a, b, c, d].every((v) => v <= 0.01)) return `M0 0 H${f(w)} V${f(h)} H0 Z`;
  return [
    `M${f(a)} 0`,
    `H${f(w - b)}`,
    b > 0 ? `A${f(b)} ${f(b)} 0 0 1 ${f(w)} ${f(b)}` : `L${f(w)} 0`,
    `V${f(h - c)}`,
    c > 0 ? `A${f(c)} ${f(c)} 0 0 1 ${f(w - c)} ${f(h)}` : `L${f(w)} ${f(h)}`,
    `H${f(d)}`,
    d > 0 ? `A${f(d)} ${f(d)} 0 0 1 0 ${f(h - d)}` : `L0 ${f(h)}`,
    `V${f(a)}`,
    a > 0 ? `A${f(a)} ${f(a)} 0 0 1 ${f(a)} 0` : `L0 0`,
    "Z",
  ].join(" ");
}

function ellipsePath(w, h, node) {
  const rx = w / 2;
  const ry = h / 2;
  const cx = rx;
  const cy = ry;
  const inner = Math.min(0.99, Math.max(0, Number(node.innerRadius) || 0));
  const start = Number(node.startAngle) || 0;
  const sweep = node.sweepAngle == null ? 360 : Math.max(-360, Math.min(360, Number(node.sweepAngle) || 0));
  if (Math.abs(sweep) >= 359.999 && inner === 0) {
    return `M0 ${f(cy)} A${f(rx)} ${f(ry)} 0 1 0 ${f(w)} ${f(cy)} A${f(rx)} ${f(ry)} 0 1 0 0 ${f(cy)} Z`;
  }
  const point = (deg, k) => {
    const a = (-deg * Math.PI) / 180;
    return [cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k];
  };
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / 5));
  const path = [];
  const first = point(start, 1);
  path.push(`M${f(first[0])} ${f(first[1])}`);
  for (let i = 1; i <= steps; i++) {
    const p = point(start + (sweep * i) / steps, 1);
    path.push(`L${f(p[0])} ${f(p[1])}`);
  }
  if (inner > 0) {
    for (let i = steps; i >= 0; i--) {
      const p = point(start + (sweep * i) / steps, inner);
      path.push(`L${f(p[0])} ${f(p[1])}`);
    }
  } else {
    path.push(`L${f(cx)} ${f(cy)}`);
  }
  path.push("Z");
  return path.join(" ");
}

function polygonPath(w, h, node, ctx) {
  if (w < 1e-6 || h < 1e-6) return "M0 0Z";
  const count = Math.max(3, Math.min(200, Math.round(Number(node.polygonCount) || 3)));
  try { return roundedPolygonPath(w, h, count, node.cornerRadius ?? 0); }
  catch (error) {
    if (!(error instanceof PenError) || error.code !== "unsupported-polygon") throw error;
    reportWarning(ctx, "polygon-corner-fallback", `polygon ${node.id} uses unsupported corner geometry`, { nodeId: node.id, property: "cornerRadius" });
    return w <= 1e9 && h <= 1e9 ? roundedPolygonPath(w, h, count) : "M0 0Z";
  }
}

function pathShape(node, ln, ctx) {
  const source = String(node.geometry ?? "");
  const geometry = esc(source);
  let vb = node.viewBox;
  if (!Array.isArray(vb) || vb.length !== 4 || vb.some((v) => !Number.isFinite(Number(v)))) {
    vb = estimatePathBBox(source);
  }
  if (!vb) return { d: geometry, transform: null };
  const [vx, vy, vw, vh] = vb.map(Number);
  if (!vw || !vh) return { d: geometry, transform: null };
  const sx = ln.width / vw;
  const sy = ln.height / vh;
  if (Math.abs(sx - 1) < 1e-6 && Math.abs(sy - 1) < 1e-6 && Math.abs(vx) < 1e-6 && Math.abs(vy) < 1e-6) {
    return { d: geometry, transform: null };
  }
  return { d: geometry, transform: `translate(${f(-vx * sx)} ${f(-vy * sy)}) scale(${f(sx)} ${f(sy)})` };
}

export function estimatePathBBox(d) {
  const tokens = String(d).match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g);
  if (!tokens) return null;
  const xs = [];
  const ys = [];
  let i = 0;
  // Walk coordinate pairs naively: numbers alternate x/y for most commands.
  let expectX = true;
  for (const token of tokens) {
    if (/^[a-zA-Z]$/.test(token)) {
      expectX = true;
      continue;
    }
    const n = Number(token);
    if (!Number.isFinite(n)) continue;
    if (expectX) xs.push(n);
    else ys.push(n);
    expectX = !expectX;
    i++;
  }
  if (xs.length < 2 || ys.length < 2) return null;
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const width = Math.max(maxX - minX, 0.0001);
  const height = Math.max(maxY - minY, 0.0001);
  return [minX, minY, width, height];
}

// ---------------------------------------------------------------------- paint

function fillsOf(node) {
  const fill = node.fill;
  if (fill == null) return [];
  return Array.isArray(fill) ? fill : [fill];
}

function resolveColorValue(value) {
  if (value == null) return null;
  if (typeof value === "object" && value.type === undefined && value.color !== undefined) value = value.color;
  return parseColor(value);
}

function emitFills(node, shape, ln, out, ctx) {
  const transform = (shape.transform ? ` transform="${shape.transform}"` : "") + (node.fillRule === "evenodd" ? ' fill-rule="evenodd"' : "");
  for (const fill of fillsOf(node)) {
    const opacity = fill && typeof fill === "object" && fill.enabled !== false && fill.opacity != null
      ? Number(fill.opacity)
      : null;
    const opacityAttr = opacity != null && Number.isFinite(opacity) ? ` fill-opacity="${f(opacity)}"` : "";
    if (fill && typeof fill === "object" && !Array.isArray(fill)) {
      if (fill.enabled === false) continue;
      if (fill.type === "gradient") {
        out.push(`<path d="${shape.d}"${transform} fill="url(#${gradientDef(fill, ln, ctx)})"${opacityAttr}/>`);
        continue;
      }
      if (fill.type === "image") {
        emitImage(fill, shape, ln, out, ctx);
        continue;
      }
      if (fill.type === "mesh_gradient") {
        try {
          const image = renderMeshPaint(fill, { budget: ctx.meshBudget });
          if (image) {
            const clip = clipFor(shape, ln, ctx);
            out.push(`<g clip-path="url(#${clip})"><image width="${f(ln.width)}" height="${f(ln.height)}" preserveAspectRatio="none" href="data:image/png;base64,${image.bytes.toString("base64")}"/></g>`);
          }
        } catch (error) {
          if (!(error instanceof PenError) || !["unsupported-mesh", "mesh-limit"].includes(error.code)) throw error;
          reportWarning(ctx, "mesh-gradient-fallback", `mesh_gradient fill on ${node.id} cannot be rendered (${error.message}); using its first color`, { nodeId: node.id, property: "fill" });
          const color = resolveColorValue(fill.colors?.[0]) ?? { r: 200, g: 200, b: 200, a: 1 };
          out.push(`<path d="${shape.d}"${transform} fill="${toCssColor(color)}"${opacityAttr}/>`);
        }
        continue;
      }
      if (fill.type === "shader") {
        reportWarning(ctx, "unsupported-shader-fill", `shader fill "${fill.url}" on ${node.id} is not supported; skipped`, { nodeId: node.id });
        continue;
      }
      if (fill.type === "color") {
        const color = resolveColorValue(fill.color);
        if (color) out.push(`<path d="${shape.d}"${transform} fill="${toCssColor(color)}"${opacityAttr}/>`);
        continue;
      }
      continue;
    }
    const color = resolveColorValue(fill);
    if (color) out.push(`<path d="${shape.d}"${transform} fill="${toCssColor(color)}"${opacityAttr}/>`);
  }
}

function emitImage(fill, shape, ln, out, ctx) {
  const href = resolveFillImage(fill.url, ctx.resolveAsset, ln.node.id, ctx.warnings, ctx.onDiagnostic);
  if (!href) return;
  const mode = fill.mode ?? "cover";
  const preserve = mode === "stretch" ? "none" : mode === "contain" ? "xMidYMid meet" : "xMidYMid slice";
  const clipId = clipFor(shape, ln, ctx);
  const opacity = fill.opacity != null ? Number(fill.opacity) : 1;
  const matrix = Array.isArray(fill.transform) ? fill.transform.map(Number) : null;
  const transform = matrix && matrix.length === 6 ? ` transform="matrix(${matrix.map(f).join(" ")})"` : "";
  out.push(
    `<g clip-path="url(#${clipId})"><image x="0" y="0" width="${f(ln.width)}" height="${f(ln.height)}" preserveAspectRatio="${preserve}" opacity="${f(opacity)}"${transform} href="${esc(href)}" xlink:href="${esc(href)}"/></g>`,
  );
}

function gradientDef(fill, ln, ctx) {
  const id = `grad${++ctx.gradientCounter}`;
  const colors = (fill.colors ?? []).map((stop) => ({
    color: resolveColorValue(stop.color) ?? { r: 0, g: 0, b: 0, a: 1 },
    position: Math.max(0, Math.min(1, Number(stop.position) || 0)),
  }));
  if (!colors.length) colors.push({ color: { r: 0, g: 0, b: 0, a: 1 }, position: 0 });
  const stops = colors
    .map((s) => `<stop offset="${f(s.position)}" stop-color="${toCssColor({ ...s.color, a: 1 })}" stop-opacity="${f(s.color.a)}"/>`)
    .join("");
  const type = fill.gradientType ?? "linear";
  const rotation = Number(fill.rotation) || 0;
  if (type === "linear") {
    const rad = (rotation * Math.PI) / 180;
    const dx = Math.sin(rad);
    const dy = -Math.cos(rad);
    const cx = ln.width / 2;
    const cy = ln.height / 2;
    const half = (Math.abs(dx) * ln.width + Math.abs(dy) * ln.height) / 2;
    ctx.defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f(cx - dx * half)}" y1="${f(cy - dy * half)}" x2="${f(cx + dx * half)}" y2="${f(cy + dy * half)}">${stops}</linearGradient>`);
    return id;
  }
  const center = fill.center ?? { x: 0.5, y: 0.5 };
  const size = fill.size ?? { width: 1, height: 1 };
  const r = Math.max(ln.width * (size.width ?? 1), ln.height * (size.height ?? 1)) / 2;
  const cx = (center.x ?? 0.5) * ln.width;
  const cy = (center.y ?? 0.5) * ln.height;
  if (type === "angular") reportWarning(ctx, "angular-gradient-fallback", "angular gradients render as radial gradients", { nodeId: ln.node.id });
  ctx.defs.push(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${f(cx)}" cy="${f(cy)}" r="${f(Math.max(r, 0.01))}">${stops}</radialGradient>`);
  return id;
}

function emitStroke(node, shape, ln, out, ctx) {
  const stroke = node.stroke;
  if (stroke == null) return;
  const list = Array.isArray(stroke) ? stroke : [stroke];
  const color = list.map((s) => resolveColorValue(s)).find(Boolean);
  if (!color) return;
  let width = 0;
  let perSide = null;
  if (node.strokeWidth && typeof node.strokeWidth === "object") {
    perSide = ["top", "right", "bottom", "left"].map((side) => Number(node.strokeWidth[side]) || 0);
    width = Math.max(...perSide);
  } else if (node.strokeWidth != null) {
    width = Number(node.strokeWidth) || 0;
  }
  if (width <= 0) return;
  const alignment = node.strokeAlignment ?? "center";
  const offset = alignment === "inner" ? width / 2 : alignment === "outer" ? -width / 2 : 0;
  const base = [];
  if (node.strokeDash?.length) base.push(`stroke-dasharray="${node.strokeDash.map((d) => f(Number(d) || 0)).join(" ")}"`);
  if (node.strokeLinecap) base.push(`stroke-linecap="${esc(node.strokeLinecap)}"`);
  if (node.strokeLinejoin) base.push(`stroke-linejoin="${esc(node.strokeLinejoin)}"`);

  const rectLike = ["frame", "rectangle", "note", "group", "page", "variants", "script", "browser"].includes(node.type);
  if (perSide && perSide.some((v) => v !== perSide[0]) && rectLike) {
    const [top, right, bottom, left] = perSide;
    const w = ln.width;
    const h = ln.height;
    const paint = `stroke="${toCssColor(color)}"`;
    if (top) out.push(`<path d="M0 ${f(top / 2)} H${f(w)}" ${paint} stroke-width="${f(top)}"${base.join(" ") ? ` ${base.join(" ")}` : ""}/>`);
    if (bottom) out.push(`<path d="M0 ${f(h - bottom / 2)} H${f(w)}" ${paint} stroke-width="${f(bottom)}"${base.join(" ") ? ` ${base.join(" ")}` : ""}/>`);
    if (left) out.push(`<path d="M${f(left / 2)} 0 V${f(h)}" ${paint} stroke-width="${f(left)}"${base.join(" ") ? ` ${base.join(" ")}` : ""}/>`);
    if (right) out.push(`<path d="M${f(w - right / 2)} 0 V${f(h)}" ${paint} stroke-width="${f(right)}"${base.join(" ") ? ` ${base.join(" ")}` : ""}/>`);
    return;
  }
  if (perSide && perSide.some((v) => v !== perSide[0])) {
    reportWarning(ctx, "stroke-width-fallback", `per-side stroke widths on ${node.id} render as one width (${width})`, { nodeId: node.id });
  }
  const transform = shape.transform ? ` transform="${shape.transform}"` : "";
  let d = shape.d;
  if (offset && rectLike) {
    const inset = offset;
    d = roundRect(Math.max(0, ln.width - 2 * inset), Math.max(0, ln.height - 2 * inset), 0, node);
    out.push(`<path d="${d}" transform="translate(${f(inset)} ${f(inset)})" fill="none" stroke="${toCssColor(color)}" stroke-width="${f(width)}"${base.join(" ") ? ` ${base.join(" ")}` : ""}/>`);
    return;
  }
  if (offset) reportWarning(ctx, "stroke-alignment-fallback", `strokeAlignment "${alignment}" on ${node.id} renders centered`, { nodeId: node.id });
  out.push(`<path d="${d}"${transform} fill="none" stroke="${toCssColor(color)}" stroke-width="${f(width)}"${base.join(" ") ? ` ${base.join(" ")}` : ""}/>`);
}

function buildFilters(node, ctx) {
  const effects = node.effect == null ? [] : Array.isArray(node.effect) ? node.effect : [node.effect];
  const active = effects.filter((e) => e && e.enabled !== false);
  if (!active.length) return null;
  const parts = [];
  const outer = active.find((e) => e.type === "shadow" && (e.shadowType ?? "outer") === "outer");
  const inner = active.find((e) => e.type === "shadow" && e.shadowType === "inner");
  const blur = active.find((e) => e.type === "blur");
  if (active.some((e) => e.type === "background_blur")) {
    reportWarning(ctx, "unsupported-background-blur", `background_blur on ${node.id} is not supported; skipped`, { nodeId: node.id });
  }
  if (active.some((e) => e.type === "shader")) {
    reportWarning(ctx, "unsupported-shader-effect", `shader effect on ${node.id} is not supported; skipped`, { nodeId: node.id });
  }
  if (blur) {
    const r = Number(blur.radius) || 0;
    if (r > 0) parts.push(`<feGaussianBlur stdDeviation="${f(r / 2)}"/>`);
  }
  if (outer) {
    const color = resolveColorValue(outer.color) ?? { r: 0, g: 0, b: 0, a: 0.25 };
    parts.push(`<feDropShadow dx="${f(Number(outer.offset?.x) || 0)}" dy="${f(Number(outer.offset?.y) || 0)}" stdDeviation="${f((Number(outer.blur) || 0) / 2)}" flood-color="${toCssColor({ ...color, a: 1 })}" flood-opacity="${f(color.a)}"/>`);
  }
  if (inner) {
    const color = resolveColorValue(inner.color) ?? { r: 0, g: 0, b: 0, a: 0.25 };
    parts.push(
      `<feOffset dx="${f(Number(inner.offset?.x) || 0)}" dy="${f(Number(inner.offset?.y) || 0)}" in="SourceAlpha" result="peen-inner-offset"/>`,
      `<feGaussianBlur in="peen-inner-offset" stdDeviation="${f((Number(inner.blur) || 0) / 2)}" result="peen-inner-blur"/>`,
      `<feComposite operator="out" in="peen-inner-blur" in2="SourceAlpha" result="peen-inner-mask"/>`,
      `<feFlood flood-color="${toCssColor({ ...color, a: 1 })}" flood-opacity="${f(color.a)}" result="peen-inner-color"/>`,
      `<feComposite operator="in" in="peen-inner-color" in2="peen-inner-mask" result="peen-inner-shadow"/>`,
      `<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="peen-inner-shadow"/></feMerge>`,
    );
  }
  if (!parts.length) return null;
  const id = `filter${++ctx.filterCounter}`;
  ctx.defs.push(`<filter id="${id}" x="-60%" y="-60%" width="220%" height="220%">${parts.join("")}</filter>`);
  return id;
}

// ----------------------------------------------------------------------- text

function emitText(node, ln, out, ctx) {
  const layout = ln.text ?? { lines: [String(node.content ?? "")], lineHeight: 16 * 1.21 };
  const fontSize = Number(node.fontSize) || 16;
  const lh = layout.lineHeight || fontSize * 1.21;
  const lines = layout.lines.length ? layout.lines : [""];
  const weight = normalizeWeight(node.fontWeight);
  const family = node.fontFamily ?? "Inter";
  const scale = familyScale(family);
  const fallback = scale === 0.94 ? "Georgia, serif" : scale === 1.25 ? "Menlo, monospace" : "Helvetica, Arial, sans-serif";
  const color = fillsOf(node).map((f) => resolveColorValue(f)).find(Boolean);
  if (!color) {
    reportWarning(ctx, "text-fill-unavailable", `text ${node.id} has no supported fill and is invisible`, { nodeId: node.id });
    return;
  }
  const align = node.textAlign ?? "left";
  const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
  const x = align === "center" ? ln.width / 2 : align === "right" ? ln.width : 0;
  const total = lines.length * lh;
  const vertical = node.textAlignVertical ?? "top";
  const top = vertical === "middle" ? (ln.height - total) / 2 : vertical === "bottom" ? ln.height - total : 0;
  const baseline = (lh - fontSize) / 2 + fontSize * 0.8;
  const spacing = Number(node.letterSpacing);
  const attrs = [
    `font-family="${esc(family)}, ${fallback}"`,
    `font-size="${f(fontSize)}"`,
    `font-weight="${weight}"`,
    `fill="${toCssColor(color)}"`,
  ];
  if (Number.isFinite(spacing) && spacing !== 0) attrs.push(`letter-spacing="${f(spacing)}"`);
  if (node.fontStyle === "italic") attrs.push(`font-style="italic"`);
  if (anchor !== "start") attrs.push(`text-anchor="${anchor}"`);
  const decorations = [node.underline ? "underline" : "", node.strikethrough ? "line-through" : ""].filter(Boolean);
  if (decorations.length) attrs.push(`text-decoration="${decorations.join(" ")}"`);
  if (node.opacity != null) { /* opacity handled by the group */ }
  const tspans = lines
    .map((line, i) => `<tspan x="${f(x)}" y="${f(top + i * lh + baseline)}">${esc(line)}</tspan>`)
    .join("");
  out.push(`<text ${attrs.join(" ")}>${tspans}</text>`);
}

function emitNote(node, ln, out) {
  const color = resolveColorValue(node.color) ?? { r: 254, g: 228, b: 132, a: 1 };
  out.push(`<path d="${roundRect(ln.width, ln.height, 3)}" fill="${toCssColor(color)}"/>`);
  const lines = String(node.content ?? "").split("\n");
  const tspans = lines
    .map((line, i) => `<tspan x="12" y="${f(18 + i * 20)}">${esc(line)}</tspan>`)
    .join("");
  out.push(`<text font-family="Inter, sans-serif" font-size="14" fill="#3a3a44">${tspans}</text>`);
}
