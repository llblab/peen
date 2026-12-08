// Layout engine: resolves sizing (fit_content / fill_container), flex positioning,
// text wrapping and produces a positioned tree used by the renderer and by Get().
import { expandResolvedRef, findNode, NODE_TYPES, resolveRefTarget, resolveVariables, themeContext } from "./doc.mjs";
import { PenError, reportWarning } from "./diagnostics.mjs";
import { measureText, lineHeightPx, wrapText, textWidth } from "./metrics.mjs";

function num(value, fallback = 0) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function parseSizing(value) {
  if (value == null) return { mode: "auto" };
  if (typeof value === "number") return { mode: "fixed", value };
  const str = String(value).trim();
  const fill = /^fill_container\s*(?:\(\s*(-?[\d.]+)\s*\))?$/i.exec(str);
  if (fill) return { mode: "fill", fallback: fill[1] === undefined ? undefined : Number(fill[1]) };
  const fit = /^fit_content\s*(?:\(\s*(-?[\d.]+)\s*\))?$/i.exec(str);
  if (fit) return { mode: "fit", fallback: fit[1] === undefined ? undefined : Number(fit[1]) };
  const n = Number(str);
  if (Number.isFinite(n)) return { mode: "fixed", value: n };
  return { mode: "auto" };
}

export function paddingOf(node) {
  const p = node.padding;
  if (p == null) return { top: 0, right: 0, bottom: 0, left: 0 };
  if (typeof p === "number" || typeof p === "string") {
    const v = num(p, 0);
    return { top: v, right: v, bottom: v, left: v };
  }
  if (Array.isArray(p)) {
    if (p.length === 2) return { top: num(p[0]), right: num(p[1]), bottom: num(p[0]), left: num(p[1]) };
    if (p.length === 4) return { top: num(p[0]), right: num(p[1]), bottom: num(p[2]), left: num(p[3]) };
    if (p.length === 1) {
      const v = num(p[0]);
      return { top: v, right: v, bottom: v, left: v };
    }
  }
  return { top: 0, right: 0, bottom: 0, left: 0 };
}

const flowOf = node => node.type === "page" || node.type === "group" || node.layout === "none" ? "none" : node.layout == null || node.layout === "horizontal" ? "horizontal" : "vertical";

function isHidden(node) {
  return node.enabled === false;
}

function visibleChildren(node) {
  return (node.children ?? []).filter((child) => child && !isHidden(child));
}

/** Expand refs (component instances) into positioned-able subtrees. */
function expandForLayout(doc, node, theme, options, budget, refs = [], depth = 0, instance = "", authoredScope = instance, reference) {
  const trace = options.trace;
  if (!node || typeof node !== "object" || (!trace && isHidden(node))) return null;
  const nodeId = instance + node.id;
  const authoredAddress = reference?.authoredAddress ?? authoredScope + (trace?.replaced.get(node) ?? node.id);
  if (++budget.nodes > 10000 || depth > 96) {
    throw new PenError("layout-limit", "layout exceeds the expanded document limit", { nodeId });
  }
  if (node.type === "ref") {
    const target = resolveRefTarget(doc, node, trace?.visit);
    if (!target || refs.includes(target)) {
      const code = target ? "cyclic-component" : "unresolved-component";
      if (trace) throw new PenError(code, `Unresolved or cyclic component "${node.ref}"`, { nodeId });
      reportWarning(options, code, `unresolved or cyclic component "${node.ref}" skipped`, { nodeId });
      return null;
    }
    if (trace && target.type === "ref") throw new PenError("invalid-override", "A reference-valued component cannot supply a stable occurrence definition", { nodeId });
    const expanded = expandResolvedRef(node, target, trace && { ...trace, address: nodeId });
    const origin = trace && { authoredAddress, instanceId: node.id, definitionId: target.id, replacement: trace.replaced.has(node) };
    return expandForLayout(doc, expanded, theme, options, budget, [...refs, target], depth + 1, instance, authoredScope, origin);
  }
  const localTheme = themeContext(theme, node.theme);
  const { children, ...props } = node;
  const missing = new Set();
  if (trace) trace.reserve(props);
  const authored = trace && Object.fromEntries(Object.entries(props).filter(([key]) => !key.startsWith("__")));
  const { id, type, ...fields } = props;
  const resolvable = trace ? Object.fromEntries(Object.entries(fields).filter(([key]) => !trace.opaque.has(key))) : fields;
  const out = { id, type, ...resolveVariables(doc, resolvable, localTheme, missing) };
  if (trace) for (const key of trace.opaque) if (Object.hasOwn(fields, key) && !key.startsWith("__")) out[key] = structuredClone(fields[key]);
  if (options.onDiagnostic) {
    for (const name of missing) options.onDiagnostic({
      severity: "warning", code: "unresolved-variable", nodeId, message: `variable "$${name}" could not be resolved`,
    });
    reportUnsupportedLayout(out, nodeId, options.onDiagnostic);
  }
  if (!trace && node.__instanceOf) out.__instanceOf = node.__instanceOf;
  if (!trace && isHidden(out)) return null;
  // Older .pen canvases used structured strokes and icon_font nodes.
  if (out.stroke && typeof out.stroke === "object" && !Array.isArray(out.stroke) && Object.hasOwn(out.stroke, "fill")) {
    const { fill, thickness, align, cap, join, dash } = out.stroke;
    out.stroke = fill;
    out.strokeWidth ??= thickness;
    out.strokeAlignment ??= align;
    out.strokeLinecap ??= cap;
    out.strokeLinejoin ??= join;
    out.strokeDash ??= dash;
  }
  if (out.type === "icon_font") {
    out.type = "icon";
    out.icon = out.iconFontName;
    out.library = out.iconFontFamily;
  }
  const isInstance = trace ? Boolean(reference) : Boolean(out.__instanceOf);
  const prefix = isInstance ? `${nodeId}/` : instance;
  const nextScope = isInstance ? `${authoredAddress}/` : authoredScope;
  if (trace) {
    trace.reserve(out);
    if (trace.addresses.has(nodeId)) throw new PenError("invalid-override", `Duplicate effective occurrence address ${nodeId}`, { nodeId });
    trace.addresses.add(nodeId);
    const sourceId = reference?.definitionId ?? node.id;
    const replacement = reference?.replacement ?? trace.replaced.has(node);
    const nested = (children ?? []).map(child => expandForLayout(doc, child, localTheme, options, budget, refs, depth + 1, prefix, nextScope)).filter(Boolean);
    const flow = flowOf(out);
    const layout = { flow, absolute: out.layoutPosition === "absolute", width: parseSizing(out.width), height: parseSizing(out.height),
      padding: flow === "none" ? paddingOf({}) : paddingOf(out), gap: flow === "none" ? 0 : num(out.gap),
      alignItems: ["center", "end"].includes(out.alignItems) ? out.alignItems : "start",
      justifyContent: ["center", "end", "space_between", "space_around"].includes(out.justifyContent) ? out.justifyContent : "start" };
    return { address: nodeId, authoredAddress, sourceId, ...(reference && { instanceId: reference.instanceId }), replacement, authored: structuredClone(authored), node: out, layout, children: nested };
  }
  if (Array.isArray(children)) out.children = children.map(child => expandForLayout(doc, child, localTheme, options, budget, refs, depth + 1, prefix)).filter(Boolean);
  return out;
}

function reportUnsupportedLayout(node, nodeId, onDiagnostic) {
  const warn = (code, message, property) => onDiagnostic({ severity: "warning", code, nodeId, message, property });
  if (!NODE_TYPES.has(node.type) && !["icon_font", "line"].includes(node.type)) {
    warn("unsupported-node-type", `node type "${node.type}" has no dedicated layout support`, "type");
  }
  for (const property of ["width", "height"]) {
    if (node[property] != null && parseSizing(node[property]).mode === "auto" &&
        !(typeof node[property] === "string" && node[property].startsWith("$"))) {
      warn("unsupported-layout-property", `${property} "${node[property]}" treated as automatic sizing`, property);
    }
  }
  for (const [property, supported] of [
    ["layout", ["none", "horizontal", "vertical"]],
    ["alignItems", ["start", "center", "end"]],
    ["justifyContent", ["start", "center", "end", "space_between", "space_around"]],
  ]) {
    if (node[property] != null && !supported.includes(node[property])) {
      warn("unsupported-layout-property", `${property} "${node[property]}" is not supported`, property);
    }
  }
  if (node.margin !== undefined) warn("unsupported-layout-property", "margin is not supported", "margin");
}

function textSizing(node, avail) {
  const growth = node.textGrowth ?? "auto";
  const style = {
    fontFamily: node.fontFamily,
    fontSize: node.fontSize,
    fontWeight: node.fontWeight,
    letterSpacing: node.letterSpacing,
    lineHeight: node.lineHeight,
  };
  const content = node.content == null ? "" : String(node.content);
  const wSpec = parseSizing(node.width);
  const hSpec = parseSizing(node.height);

  let wrapWidth = null;
  if (growth !== "auto") {
    if (wSpec.mode === "fixed") wrapWidth = wSpec.value;
    else if (wSpec.mode === "fill" && avail.width != null) wrapWidth = avail.width;
    else wrapWidth = avail.width ?? null;
  }
  const measured = measureText(content, style, growth === "auto" ? null : wrapWidth);
  let width = growth === "auto" ? measured.width : wrapWidth ?? measured.width;
  if (wSpec.mode === "fixed" && growth !== "auto") width = wSpec.value;
  if (wSpec.mode === "fill" && avail.width != null) {
    width = avail.width;
    if (growth !== "auto") {
      const re = measureText(content, style, width);
      return { width, height: growth === "fixed-width-height" ? (hSpec.mode === "fixed" ? hSpec.value : re.height) : re.height, measured: re };
    }
  }
  let height = measured.height;
  if (growth === "fixed-width-height" && hSpec.mode === "fixed") height = hSpec.value;
  return { width, height, measured };
}

/** Size of a node given the box available from its parent. */
export function measure(node, avail = {}) {
  if (!node) return { width: 0, height: 0 };
  if (node.type === "text") {
    const sized = textSizing(node, avail);
    return { width: sized.width, height: sized.height, text: sized };
  }
  const wSpec = parseSizing(node.width);
  const hSpec = parseSizing(node.height);
  const canHaveChildren = Array.isArray(node.children) && (node.type === "frame" || node.type === "group" || node.type === "variants" || node.type === "page");
  if (!canHaveChildren) {
    return {
      width: resolveAxis(wSpec, avail.width, 0),
      height: resolveAxis(hSpec, avail.height, 0),
    };
  }
  const layout = flowOf(node);
  const pad = layout === "none" ? { top: 0, right: 0, bottom: 0, left: 0 } : paddingOf(node);
  const kids = visibleChildren(node);
  const gap = num(node.gap, 0);

  if (layout === "none") {
    let maxW = 0;
    let maxH = 0;
    for (const child of kids) {
      const size = measure(child, { width: undefined, height: undefined });
      maxW = Math.max(maxW, num(child.x, 0) + size.width);
      maxH = Math.max(maxH, num(child.y, 0) + size.height);
    }
    return {
      width: resolveAxis(wSpec, avail.width, maxW),
      height: resolveAxis(hSpec, avail.height, maxH),
    };
  }

  const horizontal = layout === "horizontal";
  // Cross availability is known as soon as the own cross size is.
  const ownCrossFixed = horizontal ? hSpec : wSpec;
  const crossAvail = ownCrossFixed.mode === "fixed" ? ownCrossFixed.value - (horizontal ? pad.top + pad.bottom : pad.left + pad.right)
    : ownCrossFixed.mode === "fill" && (horizontal ? avail.height : avail.width) != null
      ? (horizontal ? avail.height : avail.width) - (horizontal ? pad.top + pad.bottom : pad.left + pad.right)
      : undefined;

  let totalMain = 0;
  let maxCross = 0;
  let count = 0;
  for (const child of kids) {
    const absolute = child.layoutPosition === "absolute";
    const childAvail = horizontal ? { width: undefined, height: crossAvail } : { width: crossAvail, height: undefined };
    const size = measure(child, childAvail);
    if (absolute) continue;
    count++;
    totalMain += horizontal ? size.width : size.height;
    maxCross = Math.max(maxCross, horizontal ? size.height : size.width);
  }
  const mainWithGaps = totalMain + Math.max(0, count - 1) * gap;
  const padMain = horizontal ? pad.left + pad.right : pad.top + pad.bottom;
  const padCross = horizontal ? pad.top + pad.bottom : pad.left + pad.right;
  const mainSpec = horizontal ? wSpec : hSpec;
  const mainFit = mainWithGaps + padMain;
  const crossFit = maxCross + padCross;
  const width = horizontal
    ? resolveAxis(wSpec, avail.width, mainFit)
    : resolveAxis(wSpec, avail.width, crossFit);
  const height = horizontal
    ? resolveAxis(hSpec, avail.height, crossFit)
    : resolveAxis(hSpec, avail.height, mainFit);
  return { width, height };
}

function resolveAxis(spec, avail, fit) {
  if (spec.mode === "fixed") return spec.value;
  if (spec.mode === "fill") return avail ?? spec.fallback ?? 0;
  if (spec.mode === "fit") return fit > 0 ? fit : (spec.fallback ?? 0);
  return fit; // auto behaves like fit_content
}

/**
 * Build a positioned tree.
 * LayoutNode = { node, x, y, width, height, children[], absX, absY, depth, index, pageId }
 */
export function layoutTree(node, avail = {}, bounds = { width: undefined, height: undefined }, warnings) {
  if (!node) return null;
  if (node.type === "text") {
    const sizing = textSizing(node, avail);
    const style = {
      fontFamily: node.fontFamily,
      fontSize: node.fontSize,
      fontWeight: node.fontWeight,
      letterSpacing: node.letterSpacing,
      lineHeight: node.lineHeight,
    };
    const growth = node.textGrowth ?? "auto";
    const wrapWidth = growth === "auto" ? null : sizing.width;
    const lines = wrapText(String(node.content ?? ""), wrapWidth, style);
    return {
      node,
      x: 0, y: 0,
      width: sizing.width,
      height: sizing.height,
      children: [],
      text: { lines, lineHeight: lineHeightPx(style), width: sizing.width },
    };
  }

  const size = measure(node, avail);
  const canHaveChildren = Array.isArray(node.children) && (node.type === "frame" || node.type === "group" || node.type === "variants" || node.type === "page");
  const ln = { node, x: 0, y: 0, width: size.width, height: size.height, children: [] };
  if (!canHaveChildren) return ln;

  const layout = flowOf(node);
  const kids = visibleChildren(node);
  const gap = num(node.gap, 0);

  if (layout === "none") {
    for (const [index, child] of kids.entries()) {
      const absolute = child.layoutPosition === "absolute";
      const childSize = measure(child, { width: undefined, height: undefined });
      const placed = layoutTree(child, { width: undefined, height: undefined }, bounds, warnings);
      if (!placed) continue;
      placed.x = num(child.x, 0);
      placed.y = num(child.y, 0);
      placed.width = childSize.width;
      placed.height = childSize.height;
      placed.index = index;
      placed.absolute = absolute;
      ln.children.push(placed);
    }
    return ln;
  }

  const horizontal = layout === "horizontal";
  const pad = paddingOf(node);
  const innerW = Math.max(0, ln.width - pad.left - pad.right);
  const innerH = Math.max(0, ln.height - pad.top - pad.bottom);
  const innerMain = horizontal ? innerW : innerH;
  const innerCross = horizontal ? innerH : innerW;

  const entries = kids.map((child, index) => {
    const absolute = child.layoutPosition === "absolute";
    const mainSpec = parseSizing(horizontal ? child.width : child.height);
    const crossSpec = parseSizing(horizontal ? child.height : child.width);
    const childAvail = horizontal
      ? { width: mainSpec.mode === "fill" ? undefined : undefined, height: innerCross }
      : { width: innerCross, height: undefined };
    const size = measure(child, childAvail);
    return { child, index, absolute, mainSpec, crossSpec, size, placed: null };
  });

  const flow = entries.filter((e) => !e.absolute);
  const fixedMain = flow.reduce((sum, e) => sum + (e.mainSpec.mode === "fill" ? 0 : (horizontal ? e.size.width : e.size.height)), 0);
  const gaps = Math.max(0, flow.length - 1) * gap;
  const freeMain = innerMain - fixedMain - gaps;
  const fillers = flow.filter((e) => e.mainSpec.mode === "fill").length;
  const fillMain = fillers > 0 ? Math.max(0, freeMain / fillers) : 0;

  let totalMain = 0;
  for (const entry of flow) {
    entry.main = entry.mainSpec.mode === "fill" ? fillMain : (horizontal ? entry.size.width : entry.size.height);
    entry.cross = entry.crossSpec.mode === "fill" ? innerCross : (horizontal ? entry.size.height : entry.size.width);
    totalMain += entry.main;
  }

  const justify = node.justifyContent ?? "start";
  const remaining = innerMain - totalMain - gaps;
  let cursor = 0;
  let spacing = 0;
  if (justify === "center") cursor = remaining / 2;
  else if (justify === "end") cursor = remaining;
  else if (justify === "space_between") spacing = flow.length > 1 ? remaining / (flow.length - 1) : 0;
  else if (justify === "space_around") {
    spacing = flow.length > 0 ? remaining / flow.length : 0;
    cursor = spacing / 2;
  }

  const align = node.alignItems ?? "start";
  for (const entry of flow) {
    const childAvail = horizontal
      ? { width: entry.main, height: innerCross }
      : { width: innerCross, height: entry.main };
    const placed = layoutTree(entry.child, childAvail, bounds, warnings);
    if (!placed) continue;
    placed.width = horizontal ? entry.main : entry.cross;
    placed.height = horizontal ? entry.cross : entry.main;
    let crossPos = 0;
    if (align === "center") crossPos = (innerCross - entry.cross) / 2;
    else if (align === "end") crossPos = innerCross - entry.cross;
    if (horizontal) {
      placed.x = pad.left + cursor;
      placed.y = pad.top + crossPos;
    } else {
      placed.x = pad.left + crossPos;
      placed.y = pad.top + cursor;
    }
    placed.index = entry.index;
    ln.children.push(placed);
    cursor += entry.main + gap + spacing;
  }

  for (const entry of entries.filter((e) => e.absolute)) {
    const placed = layoutTree(entry.child, { width: innerW, height: innerH }, bounds, warnings);
    if (!placed) continue;
    placed.x = num(entry.child.x, 0);
    placed.y = num(entry.child.y, 0);
    placed.index = entry.index;
    placed.absolute = true;
    ln.children.push(placed);
  }
  return ln;
}

/** Annotate the tree with absolute coordinates, depth and clipping problems. */
export function annotate(root, pageId, bounds = { width: undefined, height: undefined }) {
  const problems = new Map();

  const visit = (ln, offsetX, offsetY, depth, parent, index) => {
    ln.absX = offsetX + ln.x;
    ln.absY = offsetY + ln.y;
    ln.depth = depth;
    ln.parent = parent ?? null;
    ln.index = index ?? ln.index ?? 0;
    ln.pageId = pageId;
    ln.bounds = { x: ln.absX, y: ln.absY, width: ln.width, height: ln.height };
    if (parent) {
      const pb = parent;
      const outside = ln.absX < pb.absX - 0.5 || ln.absY < pb.absY - 0.5 ||
        ln.absX + ln.width > pb.absX + pb.width + 0.5 ||
        ln.absY + ln.height > pb.absY + pb.height + 0.5;
      if (outside) {
        const fully = ln.absX + ln.width <= pb.absX || ln.absY + ln.height <= pb.absY ||
          ln.absX >= pb.absX + pb.width || ln.absY >= pb.absY + pb.height;
        problems.set(ln.node.id, fully ? "fully clipped" : "partially clipped");
      }
    }
    for (const [i, child] of (ln.children ?? []).entries()) {
      visit(child, ln.absX, ln.absY, depth + 1, ln, i);
    }
  };
  visit(root, 0, 0, -1, null, 0);
  return { root, problems };
}

/** Resolve an editable occurrence tree with the same component and variable semantics as layout. */
export function resolveOccurrences(doc, { pages = doc.children, opaqueFields = [], onDiagnostic } = {}) {
  const budget = { nodes: 0 };
  let units = 0, visits = 0;
  const trace = {
    addresses: new Set(), replaced: new WeakMap(), opaque: new Set(opaqueFields),
    visit(count = 1) {
      if ((visits += count) > 1_000_000) throw new PenError("layout-limit", "occurrence lookups exceed the expansion budget");
    },
    reserve(input) {
      const work = [[input, 0]];
      while (work.length) {
        const [value, depth] = work.pop();
        units += 1 + (typeof value === "string" ? value.length : 0);
        if (depth > 384 || units > 32 * 1024 * 1024) throw new PenError("layout-limit", "occurrence data exceeds the expansion budget");
        if (value && typeof value === "object") {
          for (const [key, child] of Object.entries(value)) {
            units += key.length;
            if (units + work.length > 32 * 1024 * 1024) throw new PenError("layout-limit", "occurrence data exceeds the expansion budget");
            work.push([child, depth + 1]);
          }
        }
      }
    },
  };
  return pages.map(page => expandForLayout(doc, page, doc.__docTheme ?? {}, { onDiagnostic, trace }, budget));
}

/** Layout a whole document: one positioned tree per page. */
export function layoutDocument(doc, { warnings = new Set(), pages: sourcePages = doc.children ?? [], onDiagnostic } = {}) {
  const pages = [];
  const budget = { nodes: 0 };
  for (const page of sourcePages) {
    const expanded = expandForLayout(doc, page, doc.__docTheme ?? {}, { warnings, onDiagnostic }, budget);
    if (!expanded) continue;
    const pageNode = { ...expanded, type: "frame", layout: "none", __isPage: true };
    const kids = pageNode.children ?? [];
    let maxW = 0;
    let maxH = 0;
    const positioned = [];
    for (const [index, child] of kids.entries()) {
      const placed = layoutTree(child, { width: undefined, height: undefined }, {}, warnings);
      if (!placed) continue;
      placed.x = num(child.x, 0);
      placed.y = num(child.y, 0);
      placed.index = index;
      positioned.push(placed);
      maxW = Math.max(maxW, placed.x + placed.width);
      maxH = Math.max(maxH, placed.y + placed.height);
    }
    const root = {
      node: pageNode,
      x: 0,
      y: 0,
      width: Math.max(0, maxW),
      height: Math.max(0, maxH),
      children: positioned,
    };
    const { problems } = annotate(root, page.id, { width: root.width, height: root.height });
    pages.push({
      id: page.id,
      name: page.name ?? "Page",
      root,
      width: root.width,
      height: root.height,
      problems,
    });
  }
  return { pages, warnings };
}

export function layoutFor(doc, id, options = {}) {
  if (typeof id !== "string" || !id) throw new PenError("invalid-node-id", "path must be a non-empty node id string");
  const [rootId] = id.split("/", 1);
  const warnings = options.warnings ?? new Set();
  for (const page of doc.children) {
    if (page.id === rootId) return layoutDocument(doc, { ...options, warnings, pages: [page] });
    const branch = page.children.find((node) => node.id === rootId || findNode(node, rootId));
    if (branch) {
      // Keep the whole branch so nested layers retain their parent's layout and page-space bounds.
      return layoutDocument(doc, { ...options, warnings, pages: [{ ...page, children: [branch] }] });
    }
  }
  return { pages: [], warnings };
}

export function* layoutEntries(root, instance = null) {
  if (!root) return;
  const id = instance ? `${instance}/${root.node.id}` : root.node.id;
  yield [id, root];
  const prefix = root.node.__instanceOf ? id : instance;
  for (const child of root.children ?? []) yield* layoutEntries(child, prefix);
}

export function findLayoutNode(root, id) {
  for (const [key, node] of layoutEntries(root)) if (key === id) return node;
  return null;
}

export { textWidth };
