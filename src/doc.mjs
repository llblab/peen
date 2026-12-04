// .pen document model: parsing, node addressing, mutations and component instances.
import { findNode, findParent, uniqueId } from "./ids.mjs";

export { findNode, findParent };


export const DOC_VERSION = "2.26";

export const CONTAINER_TYPES = new Set(["page", "frame", "group", "variants"]);
export const NODE_TYPES = new Set([
  "page", "frame", "group", "variants", "ref", "rectangle", "ellipse", "path",
  "polygon", "text", "note", "icon", "script", "browser",
]);

const INTERNAL_PREFIX = "__";

/** Find a node by id, falling back to nodes of imported libraries. */
export function lookup(doc, id) {
  const hit = findNode(doc, id);
  if (hit) return hit;
  const nodes = doc.__libraries?.nodes;
  if (!nodes) return null;
  if (Object.hasOwn(nodes, id)) return nodes[id];
  return null;
}

export function createDocument() {
  return {
    version: DOC_VERSION,
    children: [{ type: "page", id: "page", name: "Page 1", children: [] }],
  };
}

export function parseDocument(text) {
  const data = typeof text === "string" ? JSON.parse(text) : structuredClone(text);
  if (!data || typeof data !== "object" || !Array.isArray(data.children)) {
    throw new Error("not a .pen document: missing children array");
  }
  // Internal fields are owned by Peen, not by the input document.
  delete data.__flatCanvas;
  delete data.__libraries;
  const original = data.children;
  const pageCount = original.filter((node) => node?.type === "page").length;
  if (pageCount && pageCount !== original.length) throw new Error("document root mixes pages with layers");
  if (!data.version) data.version = DOC_VERSION;
  const ids = new Set();
  const missing = [];
  let nodes = 0;
  function check(node, depth) {
    if (++nodes > 10000 || depth > 96) throw new Error("document exceeds the file tree limit");
    if (!node || typeof node.type !== "string" || !node.type) throw new Error("invalid node in document tree");
    if (node.type === "page" && depth > 0) throw new Error("pages cannot be nested into nodes");
    if (!node.id) missing.push(node);
    else {
      if (typeof node.id !== "string" || node.id === "document" || node.id.includes("/")) throw new Error("invalid node id");
      if (ids.has(node.id)) throw new Error(`duplicate node id: ${node.id}`);
      ids.add(node.id);
    }
    if (node.children !== undefined && !Array.isArray(node.children)) throw new Error("node children must be an array");
    for (const child of node.children ?? []) check(child, depth + 1);
  }
  for (const node of original) check(node, 0);
  for (const node of missing) {
    node.id = uniqueId(null, ids);
    ids.add(node.id);
  }
  if (!pageCount) {
    const [, minor] = /^2\.(\d+)$/.exec(data.version) ?? [];
    if (original.length || (minor !== undefined && Number(minor) < 26)) data.__flatCanvas = true;
    data.children = [{ type: "page", id: ids.has("page") ? uniqueId(null, ids) : "page", name: "Page 1", children: original }];
  }
  for (const page of data.children) page.children ??= [];
  return data;
}

export function serializeDocument(doc) {
  if (doc.__flatCanvas && (doc.children.length !== 1 || doc.children[0].type !== "page")) {
    throw new Error("a legacy flat .pen file can hold only one page");
  }
  const data = doc.__flatCanvas ? { ...doc, children: doc.children[0].children ?? [] } : doc;
  return `${JSON.stringify(stripInternal(data), null, 2)}\n`;
}

export function stripInternal(value) {
  if (Array.isArray(value)) return value.map(stripInternal);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (key.startsWith(INTERNAL_PREFIX)) continue;
      out[key] = stripInternal(val);
    }
    return out;
  }
  return value;
}

/** Deep clone that keeps ids (an instance view of a component). */
export function cloneKeepIds(node) {
  return structuredClone(node);
}

// ---------------------------------------------------------------- addressing

export function isContainer(node) {
  return !!node && CONTAINER_TYPES.has(node.type);
}

/** Reject sizing values the layout engine cannot honour. */
export function validateSizing(data, via = "node") {
  if (!data || typeof data !== "object") return data;
  for (const axis of ["width", "height"]) {
    const value = data[axis];
    if (typeof value === "string" && /%|vh|vw|calc\(/.test(value)) {
      throw new Error(`${via}: ${axis} "${value}" is not supported; use a number, fill_container or fit_content`);
    }
  }
  if (data.alignItems && !["start", "center", "end"].includes(data.alignItems)) {
    throw new Error(`${via}: alignItems "${data.alignItems}" is not supported`);
  }
  if (data.margin !== undefined) throw new Error(`${via}: "margin" is not supported; use padding on the parent`);
  return data;
}

/** Resolve an id or an instance path ("instanceId/childId/..."). */
export function resolvePath(doc, path) {
  if (typeof path !== "string" || !path) throw new Error("path must be a non-empty node id string");
  const segments = path.split("/");
  if (segments.length === 1) {
    if (path === "document") return { node: doc, parent: null, index: -1, isDocument: true };
    const hit = findParent(doc, path);
    if (hit) return hit;
    const libNode = lookup(doc, path);
    if (libNode) return { node: libNode, parent: null, index: -1, library: true };
    throw new Error(`node not found: ${path}`);
  }
  const root = findParent(doc, segments[0]);
  if (!root) throw new Error(`node not found: ${segments[0]}`);
  let current = root.node;
  const rel = [];
  for (let i = 1; i < segments.length; i++) {
    const expanded = expandNode(doc, current);
    const child = findNode(expanded, segments[i]);
    if (!child) {
      throw new Error(`node not found inside instance: ${segments.slice(0, i + 1).join("/")}`);
    }
    rel.push(segments[i]);
    current = child;
  }
  return { node: current, parent: null, index: -1, instance: { refNode: root.node, relPath: rel.join("/") } };
}

/**
 * Expand a node for reading: refs become component copies with overrides applied.
 * Returns a detached clone (never mutate the result).
 */
export function expandNode(doc, node) {
  if (!node || typeof node !== "object") return node;
  if (node.type !== "ref") return cloneKeepIds(node);
  const resolved = resolveRefTarget(doc, node);
  if (!resolved) return { ...cloneKeepIds({ ...node, type: "frame" }), children: [] };
  return applyRefOverrides(node, resolved);
}

/** Pick the component a ref points at (handles `variants` nodes). */
export function resolveRefTarget(doc, refNode) {
  const target = lookup(doc, refNode.ref);
  if (!target) return null;
  if (target.type !== "variants") return target;
  const axes = target.reusable ?? {};
  const wanted = { ...refNode.variant };
  for (const [axis, values] of Object.entries(axes)) {
    if (wanted[axis] == null && Array.isArray(values) && values.length) wanted[axis] = values[0];
  }
  const candidates = (target.children ?? []).filter((c) => c.reusable && typeof c.reusable === "object");
  let match = candidates.find((c) =>
    Object.entries(c.reusable).every(([axis, value]) => wanted[axis] == null || wanted[axis] === value));
  if (!match) match = candidates[0];
  const fallback = (target.children ?? []).find((c) => c.reusable === true);
  return match ?? fallback ?? null;
}

/** Component subtree as an instance: ids kept, overrides from the ref applied. */
function applyRefOverrides(refNode, component) {
  const root = cloneKeepIds(component);
  const overrides = refNode.descendants ?? {};
  const selfProps = {};
  for (const [key, value] of Object.entries(refNode)) {
    if (["id", "type", "ref", "descendants", "variant", "children", "reusable"].includes(key)) continue;
    if (key.startsWith(INTERNAL_PREFIX)) continue;
    selfProps[key] = value;
  }
  Object.assign(root, selfProps);
  root.__instanceOf = refNode.ref;
  root.__instanceRootId = refNode.id;
  if (!root.id) root.id = refNode.id;
  root.id = refNode.id;

  // Override keys are component descendant ids or id paths ("inner/child").
  for (const [key, override] of Object.entries(overrides)) {
    applyDescendantOverride(root, key, override);
  }
  markInstanceTree(root, refNode.id);
  return root;
}

function applyDescendantOverride(root, key, override) {
  if (!override || typeof override !== "object") return;
  const segments = key.split("/");
  let target = root;
  for (const [i, segment] of segments.entries()) {
    if (target.type === "ref") {
      // Let the nested ref resolve its own component (and variant) when expanded.
      const remaining = segments.slice(i).join("/");
      const descendants = target.descendants ?? {};
      const previous = Object.hasOwn(descendants, remaining) ? descendants[remaining] : undefined;
      const patch = cloneKeepIds(override);
      target.descendants = { ...descendants, [remaining]: patch.type ? patch : { ...previous, ...patch } };
      return;
    }
    if (target.id !== segment) target = findNode(target, segment);
    if (!target) return;
  }
  const patch = cloneKeepIds(override);
  if (patch.type) {
    patch.id ??= target.id;
    for (const prop of Object.keys(target)) delete target[prop];
  }
  Object.assign(target, patch);
}

function markInstanceTree(node, rootId, pathParts = []) {
  if (!node || typeof node !== "object") return;
  node.__instanceRootId = rootId;
  if (pathParts.length) node.__instancePath = pathParts.join("/");
  for (const child of node.children ?? []) {
    markInstanceTree(child, rootId, [...pathParts, child.id]);
  }
}

// ---------------------------------------------------------------- variables
export function themeContext(parentTheme, nodeTheme) {
  if (!nodeTheme) return parentTheme ?? {};
  return { ...(parentTheme ?? {}), ...nodeTheme };
}

export function variableValue(doc, name, theme, seen = new Set()) {
  if (seen.has(name) || seen.size >= 64) return undefined;
  seen.add(name);
  const from = [doc.variables, doc.__libraries?.variables].find((vars) => vars && Object.hasOwn(vars, name));
  const def = from?.[name];
  if (!def) return undefined;
  const values = Array.isArray(def.value) ? def.value : [{ value: def.value, theme: undefined }];
  if (!values.length) return undefined;
  let best;
  let bestScore = -1;
  for (const entry of values) {
    const entryTheme = entry.theme ?? {};
    let score = 0;
    let matches = true;
    for (const [axis, value] of Object.entries(entryTheme)) {
      if ((theme ?? {})[axis] !== value) { matches = false; break; }
      score++;
    }
    if (matches && score > bestScore) { best = entry.value; bestScore = score; }
  }
  if (best === undefined) best = values[0].value;
  return typeof best === "string" && best.startsWith("$") ? variableValue(doc, best.slice(1), theme, seen) : best;
}

export function resolveValue(doc, value, theme, kind) {
  if (typeof value === "string" && value.startsWith("$")) {
    const name = value.slice(1);
    const resolved = variableValue(doc, name, theme);
    if (resolved === undefined) return { value: undefined, missing: name };
    return { value: resolved };
  }
  if (kind === "color" && Array.isArray(value)) return { value };
  return { value };
}

/** Resolve every `$var` in a node subtree; returns { node, missing[] }. */
export function resolveVariables(doc, node, theme, missing = new Set()) {
  const localTheme = themeContext(theme, node.theme);
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith(INTERNAL_PREFIX)) continue;
    if (key === "children" && Array.isArray(value)) {
      out.children = value.map((child) => resolveVariables(doc, child, localTheme, missing));
      continue;
    }
    if (typeof value === "string" && value.startsWith("$")) {
      const name = value.slice(1);
      const resolved = variableValue(doc, name, localTheme);
      if (resolved === undefined) { missing.add(name); out[key] = value; }
      else out[key] = resolved;
      continue;
    }
    if (Array.isArray(value)) {
      out[key] = value.map((entry) => {
        if (entry && typeof entry === "object") return resolveVariables(doc, entry, localTheme, missing);
        if (typeof entry === "string" && entry.startsWith("$")) {
          const resolved = variableValue(doc, entry.slice(1), localTheme);
          if (resolved === undefined) missing.add(entry.slice(1));
          return resolved ?? entry;
        }
        return entry;
      });
      continue;
    }
    if (value && typeof value === "object") {
      out[key] = resolveVariables(doc, value, localTheme, missing);
      continue;
    }
    out[key] = value;
  }
  return out;
}

export function setVariables(doc, variables, replace = false) {
  const next = replace ? {} : { ...(doc.variables ?? {}) };
  const themes = { ...(doc.themes ?? {}) };
  for (const [name, def] of Object.entries(variables ?? {})) {
    if (!name || name.startsWith("$") || name === "__proto__") throw new Error(`invalid variable name: ${name}`);
    if (!def || typeof def !== "object" || Array.isArray(def)) {
      throw new Error(`variable "${name}" must be an object with type and value`);
    }
    if (!["color", "number", "string", "boolean"].includes(def.type)) {
      throw new Error(`variable "${name}" has unsupported type "${def.type}"`);
    }
    if (def.value === undefined) throw new Error(`variable "${name}" is missing value`);
    const entries = Array.isArray(def.value) ? def.value : [{ value: def.value }];
    for (const entry of entries) {
      for (const [axis, value] of Object.entries(entry.theme ?? {})) {
        const list = new Set(themes[axis] ?? []);
        list.add(value);
        themes[axis] = [...list];
      }
    }
    next[name] = def;
  }
  doc.variables = next;
  if (Object.keys(themes).length) doc.themes = themes;
  return { variables: next, themes: doc.themes };
}

// ---------------------------------------------------------------- mutations

export function defaultChildren(node) {
  if (!Array.isArray(node.children)) node.children = [];
  return node.children;
}

export function newId(doc, taken) {
  return uniqueId(doc, taken);
}

/** Give ids to a fresh subtree, returning the root id. */
export function materialize(doc, data, taken) {
  const node = cloneKeepIds(data);
  const assign = (n) => {
    n.id = uniqueId(doc, taken);
    taken?.add(n.id);
    for (const child of n.children ?? []) assign(child);
  };
  assign(node);
  return node;
}

export function insertNode(doc, parentPath, data, context = {}) {
  if (!data || typeof data !== "object") throw new Error("Insert needs a node object");
  if (Array.isArray(data)) throw new Error("Insert accepts a single node, not an array");
  validateSizing(data, "Insert");
  const parent = parentPath === "document" || parentPath === undefined
    ? doc
    : editTarget(doc, parentPath).node;
  if (parent !== doc) {
    if (parent.type === "ref") throw new Error("cannot add children inside a component instance; edit the component instead");
    if (!isContainer(parent)) throw new Error(`node type "${parent.type}" cannot have children`);
  }
  const type = data.type;
  if (type === "page") {
    if (parent !== doc) throw new Error("pages can only be inserted into the document");
    if (doc.__flatCanvas) throw new Error("a legacy flat .pen file can hold only one page");
    const page = materialize(doc, { type: "page", name: data.name ?? `Page ${doc.children.length + 1}`, ...data, children: data.children ?? [] }, context.taken);
    page.type = "page";
    doc.children.push(page);
    return page.id;
  }
  if (!type || !NODE_TYPES.has(type)) throw new Error(`unknown node type "${type}"`);
  if (parent === doc) throw new Error("only pages can be direct children of the document");
  if (type === "ref") {
    if (!data.ref || typeof data.ref !== "string") throw new Error("a ref node needs a ref id");
    const target = lookup(doc, data.ref);
    if (!target) throw new Error(`ref target not found: ${data.ref}`);
    if (containsNode(target, parent)) throw new Error("a component cannot contain an instance of itself");
    const ref = cloneKeepIds(data);
    ref.type = "ref";
    ref.id = uniqueId(doc, context.taken);
    context.taken?.add(ref.id);
    defaultChildren(parent).push(ref);
    return ref.id;
  }
  if (type === "variants") {
    const variant = materialize(doc, data, context.taken);
    defaultChildren(parent).push(variant);
    return variant.id;
  }
  const node = materialize(doc, data, context.taken);
  defaultChildren(parent).push(node);
  return node.id;
}

export function containsNode(root, node) {
  if (!root || !node) return false;
  if (root === node) return true;
  return (root.children ?? []).some((child) => containsNode(child, node));
}

function editTarget(doc, path) {
  const hit = resolvePath(doc, path);
  if (hit.library) throw new Error("imported library components are read-only; create an instance instead");
  return hit;
}

export function updateNode(doc, path, data) {
  if (!data || typeof data !== "object") throw new Error("Update needs an object");
  validateSizing(data, "Update");
  const hit = editTarget(doc, path);
  if (hit.isDocument) throw new Error("cannot update the document root here; use SetVariables");
  if (data.children !== undefined) throw new Error("Update cannot change children; use Replace for that");
  for (const forbidden of ["id", "type", "ref"]) {
    if (data[forbidden] !== undefined && String(data[forbidden]) !== String(hit.node[forbidden])) {
      throw new Error(`Update cannot change the "${forbidden}" property`);
    }
  }
  const patch = { ...data };
  delete patch.id;
  delete patch.type;
  delete patch.ref;
  if (hit.instance) {
    const { refNode, relPath } = hit.instance;
    if (refNode.type !== "ref") throw new Error("instance path into a non-instance node");
    refNode.descendants = refNode.descendants ?? {};
    const existing = refNode.descendants[relPath];
    if (existing && typeof existing === "object" && !Array.isArray(existing)) {
      refNode.descendants[relPath] = { ...existing, ...patch };
    } else {
      refNode.descendants[relPath] = { ...patch };
    }
    return;
  }
  Object.assign(hit.node, patch);
}

export function replaceNode(doc, path, data) {
  if (!data || typeof data !== "object") throw new Error("Replace needs a node object");
  validateSizing(data, "Replace");
  const hit = editTarget(doc, path);
  if (hit.isDocument) throw new Error("cannot replace the document");
  const next = cloneKeepIds(data);
  if (hit.instance) {
    const { refNode, relPath } = hit.instance;
    if (!next.type) next.type = hit.node.type;
    refNode.descendants = refNode.descendants ?? {};
    refNode.descendants[relPath] = next;
    return hit.node.id;
  }
  const parent = hit.parent ?? doc;
  if ((parent === doc) !== (next.type === "page")) throw new Error("only pages can be direct children of the document");
  const children = defaultChildren(parent);
  const id = uniqueId(doc);
  assignIds(doc, next, id);
  children[hit.index] = next;
  return next.id;
}

function assignIds(doc, node, forcedRootId) {
  node.id = forcedRootId ?? uniqueId(doc);
  for (const child of node.children ?? []) assignIds(doc, child);
}

export function copyNode(doc, path, parentPath, override = {}, context = {}) {
  const source = resolvePath(doc, path);
  if (source.isDocument) throw new Error("cannot copy the document");
  if (source.instance) throw new Error("cannot copy a node inside a component instance; copy the instance instead");
  const node = source.node;
  const target = parentPath === undefined || parentPath === "document"
    ? (parentPath === "document" ? doc : source.parent ?? doc)
    : editTarget(doc, parentPath).node;
  if (target !== doc && !isContainer(target)) throw new Error(`node type "${target.type}" cannot have children`);
  const extra = { ...override };
  delete extra.children;
  if (node.type === "page") {
    if (target !== doc) throw new Error("pages can only be copied into the document");
    if (doc.__flatCanvas) throw new Error("a legacy flat .pen file can hold only one page");
    const page = cloneKeepIds({ ...node, ...extra, type: "page", children: [] });
    page.id = uniqueId(doc, context.taken);
    page.children = cloneSubtreeWithNewIds(doc, node.children ?? [], context.taken);
    doc.children.push(page);
    return page.id;
  }
  if (target === doc) throw new Error("only pages can be direct children of the document");
  const isReusable = node.reusable === true || (node.reusable && typeof node.reusable === "object") || node.type === "variants";
  const insideOwnComponent = node.reusable === true && containsNode(node, target);
  if (isReusable && !insideOwnComponent) {
    const ref = { ...extra, type: "ref", ref: source.library ? path : node.id, id: uniqueId(doc, context.taken) };
    if (node.type === "variants" && !ref.variant && extra.variant) ref.variant = extra.variant;
    defaultChildren(target).push(ref);
    context.taken?.add(ref.id);
    return ref.id;
  }
  const copy = cloneKeepIds({ ...node, ...extra });
  copy.id = uniqueId(doc, context.taken);
  if (override.descendants) {
    copy.descendants = override.descendants;
  }
  copy.children = cloneSubtreeWithNewIds(doc, node.children ?? [], context.taken);
  defaultChildren(target).push(copy);
  return copy.id;
}

export function cloneSubtreeWithNewIds(doc, children, taken) {
  return children.map((child) => {
    const copy = cloneKeepIds(child);
    const assign = (n) => {
      n.id = uniqueId(doc, taken);
      taken?.add(n.id);
      for (const c of n.children ?? []) assign(c);
    };
    assign(copy);
    return copy;
  });
}

export function moveNode(doc, path, parentPath, index) {
  const hit = editTarget(doc, path);
  if (hit.isDocument) throw new Error("cannot move the document");
  if (hit.instance) throw new Error("nodes inside a component instance cannot be moved");
  const node = hit.node;
  const oldParent = hit.parent ?? doc;
  const sameParent = parentPath === undefined || parentPath === null;
  const newParent = sameParent ? oldParent : editTarget(doc, parentPath).node;
  if (newParent !== doc && !isContainer(newParent)) {
    throw new Error(`node type "${newParent.type}" cannot have children`);
  }
  if (newParent !== doc && containsNode(node, newParent)) {
    throw new Error("cannot move a node into its own subtree");
  }
  if (newParent === doc && node.type !== "page") throw new Error("only pages can be children of the document");
  if (newParent !== doc && node.type === "page") throw new Error("pages cannot be nested into nodes");
  const from = defaultChildren(oldParent);
  const at = from.indexOf(node);
  if (at >= 0) from.splice(at, 1);
  const to = defaultChildren(newParent);
  const target = index == null ? to.length : Math.max(0, Math.min(to.length, index));
  to.splice(target, 0, node);
}

export function deleteNode(doc, path) {
  const hit = editTarget(doc, path);
  if (hit.isDocument) throw new Error("cannot delete the document");
  if (hit.instance) {
    // Deleting inside an instance is expressed as disabling the descendant.
    const { refNode, relPath } = hit.instance;
    refNode.descendants = refNode.descendants ?? {};
    const existing = refNode.descendants[relPath];
    refNode.descendants[relPath] = { ...(existing ?? {}), enabled: false };
    return;
  }
  const parent = hit.parent ?? doc;
  const children = defaultChildren(parent);
  const at = children.indexOf(hit.node);
  if (at >= 0) children.splice(at, 1);
  if (parent === doc && !children.length) {
    children.push({ type: "page", id: uniqueId(doc), name: "Page 1", children: [] });
  }
}
