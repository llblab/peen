import { resolvePath } from "./doc.mjs";
import { layoutEntries } from "./layout.mjs";

export const MAX_PAGE_SIZE = 100;
export const MAX_DEPTH = 8;

function crop(s, length = 180) {
  return typeof s === "string" && s.length > length ? `${s.slice(0, length)}…` : s;
}

// Keep metadata, base64 images, SVG data and large text from dominating stdout.
function compact(value, budget, depth = 0) {
  if (--budget.left < 0 || depth === 4 && value && typeof value === "object") {
    budget.truncated = true;
    return "[omitted]";
  }
  if (typeof value === "string") {
    const shown = crop(value, 400);
    budget.truncated ||= shown !== value;
    return shown;
  }
  if (value === null || typeof value !== "object") return value;
  const entries = Array.isArray(value) ? value : Object.entries(value);
  const max = Array.isArray(value) ? 12 : 16;
  const result = [];
  for (const entry of entries.slice(0, max)) {
    if (budget.left <= 0) break;
    result.push(Array.isArray(value) ? compact(entry, budget, depth + 1) : [crop(entry[0], 64), compact(entry[1], budget, depth + 1)]);
  }
  budget.truncated ||= result.length < entries.length;
  return Array.isArray(value) ? result : Object.fromEntries(result);
}

const PROPERTIES = ["x", "y", "width", "height", "layout", "layoutPosition", "padding", "gap", "justifyContent", "alignItems", "clip", "enabled", "rotation", "opacity", "flipX", "flipY", "fill", "stroke", "strokeWidth", "strokeDash", "strokeAlignment", "cornerRadius", "effect", "theme", "reusable", "variant", "ref", "content", "fontFamily", "fontSize", "fontWeight", "fontStyle", "textGrowth", "textAlign", "textAlignVertical", "lineHeight", "letterSpacing", "underline", "strikethrough", "href", "library", "icon", "iconFontFamily", "iconFontName", "fillRule", "viewBox", "innerRadius", "startAngle", "sweepAngle", "polygonCount"];

export function documentIndex(doc) {
  const rows = [];
  const byId = new Map();
  function add(node, parent) {
    const row = { node, parent, pageId: parent?.pageId ?? node.id, depth: parent ? parent.depth + 1 : 0 };
    rows.push(row);
    byId.set(node.id, row);
    for (const child of node.children ?? []) add(child, row);
  }
  for (const page of doc.children) add(page, null);
  return { rows, byId };
}

function label(node) {
  return { id: node.id, type: node.type, name: crop(node.name) ?? null };
}

function summary(row) {
  const ancestors = [];
  for (let current = row.parent; current; current = current.parent) ancestors.unshift(current.node.id);
  return { ...label(row.node), pageId: row.pageId, parentId: row.parent?.node.id ?? null,
    path: [...ancestors, row.node.id], children: row.node.children?.length ?? 0 };
}

export function search(doc, { pageId, name, type, limit, offset }) {
  const { rows, byId } = documentIndex(doc);
  if (pageId && byId.get(pageId)?.node.type !== "page") throw new Error(`page not found: ${pageId}`);
  const query = name?.toLowerCase();
  const matches = rows.filter(({ node, pageId: page }) => (!pageId || pageId === page) &&
    (!type || type === node.type) && (query === undefined || (typeof node.name === "string" && node.name.toLowerCase().includes(query))));
  const results = matches.slice(offset, offset + limit).map(summary);
  return { total: matches.length, nextOffset: offset + results.length < matches.length ? offset + results.length : null, results };
}

export function inspect(session, { id, depth, limit, instances }) {
  const { byId } = documentIndex(session.doc);
  const hit = resolvePath(session.doc, id);
  if (hit.isDocument) throw new Error("get requires a page or layer id");
  const row = byId.get(id);
  const instanceRoot = hit.instance && byId.get(hit.instance.refNode.id);
  const rootRow = row ?? instanceRoot;
  const ancestors = [];
  for (let current = row?.parent ?? instanceRoot; current; current = current.parent) ancestors.unshift(label(current.node));
  const page = rootRow && session.layoutFor(id).pages[0];
  const layout = new Map(layoutEntries(page?.root));
  let remaining = limit;
  const budget = { left: 180, truncated: false };
  let truncated = false;
  function item(node, level, prefix, key = prefix ? `${prefix}/${node.id}` : node.id) {
    remaining--;
    const ln = layout.get(key);
    const expanded = instances && ln?.node.__instanceOf;
    const children = expanded ? ln.node.children ?? [] : node.children ?? [];
    const childPrefix = expanded ? key : prefix;
    const shown = []; 
    const props = {};
    for (const name of PROPERTIES) if (Object.hasOwn(node, name)) {
      if (budget.left <= 0) { budget.truncated = true; break; }
      props[name] = compact(node[name], budget);
    }
    if (level < depth) for (const child of children) {
      if (remaining === 0) break;
      shown.push(item(child, level + 1, childPrefix));
    }
    const omitted = children.length - shown.length;
    truncated ||= omitted > 0;
    return { ...label(node), id: key, props, bounds: ln ? { x: ln.absX, y: ln.absY, width: ln.width, height: ln.height } : null,
      childCount: children.length, omittedChildren: omitted, children: shown };
  }
  const tree = item(hit.node, 0, hit.instance ? id.slice(0, id.lastIndexOf("/")) : null, id);
  return { pageId: rootRow?.pageId ?? null, ancestors, truncated, propsTruncated: budget.truncated, node: tree };
}
