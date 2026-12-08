// .pen document model: parsing, node addressing, mutations and component instances.
import { findNode, findParent, uniqueId, walk } from "./ids.mjs";
import { PenError } from "./diagnostics.mjs";

export { findNode, findParent };


export const DOC_VERSION = "2.26";

export const CONTAINER_TYPES = new Set(["page", "frame", "group", "variants"]);
export const NODE_TYPES = new Set([
  "page", "frame", "group", "variants", "ref", "rectangle", "ellipse", "path",
  "polygon", "text", "note", "icon", "script", "browser",
]);

const INTERNAL_PREFIX = "__";

/** Find a node by id, falling back to nodes of imported libraries. */
export function lookup(doc, id, visit) {
  const hit = findNode(doc, id, visit);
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

function checkTree(roots, checkId, depth = 0) {
  let nodes = 0;
  function check(node, level) {
    if (++nodes > 10000 || level > 96) throw new PenError("document-limit", "document exceeds the file tree limit");
    if (!node || typeof node !== "object" || Array.isArray(node) || typeof node.type !== "string" || !node.type) {
      throw new PenError("invalid-node", "invalid node in document tree");
    }
    if (node.type === "page" && level > 0) throw new PenError("invalid-node", "pages cannot be nested into nodes");
    checkId?.(node);
    if (node.children !== undefined && !Array.isArray(node.children)) {
      throw new PenError("invalid-node", "node children must be an array", { nodeId: node.id });
    }
    for (const child of node.children ?? []) check(child, level + 1);
  }
  for (const node of roots) check(node, depth);
}

function checkId(id) {
  if (typeof id !== "string" || !id || id === "document" || id.includes("/")) {
    throw new PenError("invalid-node-id", "invalid node id");
  }
}

export function parseDocument(text) {
  let data;
  if (typeof text === "string") {
    try { data = JSON.parse(text); }
    catch (error) {
      // Preserve SyntaxError for existing callers of parseDocument.
      throw Object.assign(error, { code: "invalid-json" });
    }
  } else {
    try { data = structuredClone(text); }
    catch (cause) {
      throw new PenError("invalid-document", "not a .pen document: input cannot be cloned", { cause });
    }
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.children)) {
    throw new PenError("invalid-document", "not a .pen document: missing children array");
  }
  // Internal fields are owned by Peen, not by the input document.
  delete data.__flatCanvas;
  delete data.__libraries;
  const original = data.children;
  const pageCount = original.filter((node) => node?.type === "page").length;
  if (pageCount && pageCount !== original.length) throw new PenError("mixed-root", "document root mixes pages with layers");
  if (!data.version) data.version = DOC_VERSION;
  const ids = new Set();
  const missing = [];
  checkTree(original, (node) => {
    if (!node.id) missing.push(node);
    else {
      checkId(node.id);
      if (ids.has(node.id)) throw new PenError("duplicate-node-id", `duplicate node id: ${node.id}`, { nodeId: node.id });
      ids.add(node.id);
    }
  });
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

export function documentData(doc) {
  if (doc.__flatCanvas && (doc.children.length !== 1 || doc.children[0].type !== "page")) {
    throw new PenError("invalid-flat-canvas", "a legacy flat .pen file can hold only one page");
  }
  return stripInternal(doc.__flatCanvas ? { ...doc, children: doc.children[0].children ?? [] } : doc);
}

export function serializeDocument(doc) {
  return `${JSON.stringify(documentData(doc), null, 2)}\n`;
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
      throw new PenError("invalid-edit", `${via}: ${axis} "${value}" is not supported; use a number, fill_container or fit_content`);
    }
  }
  if (data.alignItems && !["start", "center", "end"].includes(data.alignItems)) {
    throw new PenError("invalid-edit", `${via}: alignItems "${data.alignItems}" is not supported`);
  }
  if (data.margin !== undefined) throw new PenError("invalid-edit", `${via}: "margin" is not supported; use padding on the parent`);
  return data;
}

/** Resolve an id or an instance path ("instanceId/childId/..."). */
export function resolvePath(doc, path) {
  return locatePath(doc, path);
}

function locatePath(doc, path, onScope) {
  if (typeof path !== "string" || !path) throw new PenError("invalid-node-id", "path must be a non-empty node id string");
  const segments = path.split("/");
  if (segments.length === 1) {
    if (path === "document") return { node: doc, parent: null, index: -1, isDocument: true };
    const hit = findParent(doc, path);
    if (hit) return hit;
    const libNode = lookup(doc, path);
    if (libNode) return { node: libNode, parent: null, index: -1, library: true };
    throw new PenError("node-not-found", `node not found: ${path}`, { nodeId: path });
  }
  const root = findParent(doc, segments[0]);
  if (!root) throw new PenError("node-not-found", `node not found: ${segments[0]}`, { nodeId: segments[0] });
  return locateDescendant(doc, root.node, segments.slice(1), onScope);
}

function locateDescendant(doc, root, segments, onScope) {
  let current = root;
  for (const [i, id] of segments.entries()) {
    const expanded = expandNode(doc, current);
    if (current.type === "ref") onScope?.(expanded);
    current = findNode(expanded, id);
    if (!current) {
      const nodeId = [root.id, ...segments.slice(0, i + 1)].join("/");
      throw new PenError("node-not-found", `node not found inside instance: ${nodeId}`, { nodeId });
    }
  }
  return { node: current, parent: null, index: -1, instance: { refNode: root, relPath: segments.join("/") } };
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
  return expandResolvedRef(node, resolved);
}

/** Pick the component a ref points at (handles `variants` nodes). */
export function resolveRefTarget(doc, refNode, visit) {
  const target = lookup(doc, refNode.ref, visit);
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
export function expandResolvedRef(refNode, component, trace) {
  trace?.reserve(component);
  trace?.reserve(refNode);
  if (trace && (Object.hasOwn(refNode, "children") || refNode.descendants !== undefined && (!refNode.descendants || typeof refNode.descendants !== "object" || Array.isArray(refNode.descendants)))) {
    throw new PenError("invalid-override", "Invalid component instance children or override map", { nodeId: trace.address });
  }
  const root = cloneKeepIds(component);
  const overrides = refNode.descendants ?? {};
  const selfProps = {};
  for (const [key, value] of Object.entries(refNode)) {
    if (["id", "type", "ref", "descendants", "variant", "children", "reusable"].includes(key)) continue;
    if (key.startsWith(INTERNAL_PREFIX)) continue;
    selfProps[key] = value;
  }
  Object.assign(root, cloneKeepIds(selfProps));
  root.__instanceOf = refNode.ref;
  root.__instanceRootId = refNode.id;
  if (!root.id) root.id = refNode.id;
  root.id = refNode.id;

  const entries = Object.entries(overrides);
  if (trace && entries.length) {
    // Strict readers only accept targets identifiable in the original component scope.
    const plan = entries.map(([key, patch]) => [key, patch, overrideTarget(root, key, patch, trace)]);
    const retired = new Set();
    const assigned = new Map(), forwarded = new Map();
    for (const [key, patch, { target, remaining }] of plan) {
      if (remaining !== undefined) {
        const paths = forwarded.get(target) ?? new Set();
        if (paths.has(remaining)) invalidOverride(trace, key);
        paths.add(remaining);
        forwarded.set(target, paths);
        continue;
      }
      if (retired.has(target)) invalidOverride(trace, key);
      if (patch.type || Object.hasOwn(patch, "children")) {
        if (assigned.has(target)) invalidOverride(trace, key);
        const added = [];
        if (patch.type && patch.id !== undefined && patch.id !== target.id) added.push(patch.id);
        for (const pending = Array.isArray(patch.children) ? [...patch.children] : []; pending.length;) {
          trace.visit();
          const child = pending.pop();
          if (!child || typeof child !== "object") invalidOverride(trace, key);
          if (Object.hasOwn(child, "id")) added.push(child.id);
          if (Array.isArray(child.children)) for (const grandchild of child.children) pending.push(grandchild);
        }
        if (added.some(id => id === root.id || findNode(root, id, trace.visit) && !findNode(target, id, trace.visit))) invalidOverride(trace, key);
        retired.add(target);
      }
      const fields = assigned.get(target) ?? new Set();
      for (const field of Object.keys(patch)) {
        if (fields.has(field)) invalidOverride(trace, key);
        fields.add(field);
      }
      assigned.set(target, fields);
    }
    const parents = new WeakMap();
    for (const pending = [root]; pending.length;) {
      const parent = pending.pop();
      for (const child of parent.children ?? []) { trace.visit(); parents.set(child, parent); pending.push(child); }
    }
    for (const [key, , { target, remaining }] of plan) {
      if (remaining !== undefined && (retired.has(target) || assigned.get(target)?.has("descendants"))) invalidOverride(trace, key);
      for (let node = parents.get(target); node; node = parents.get(node)) {
        trace.visit();
        if (retired.has(node)) invalidOverride(trace, key);
      }
    }
    for (const [key, patch, destination] of plan) applyDescendantOverride(key, patch, destination, trace);
  } else {
    // Legacy edits can deliberately address an ID produced by a preceding override.
    for (const [key, patch] of entries) applyDescendantOverride(key, patch, overrideTarget(root, key, patch));
  }
  markInstanceTree(root, refNode.id);
  return root;
}

function invalidOverride(trace, key) {
  if (trace) throw new PenError("invalid-override", `Invalid or overlapping descendant override ${key}`, { nodeId: `${trace.address}/${key}` });
}

function overrideTarget(root, key, override, trace) {
  if (!override || typeof override !== "object" || Array.isArray(override)) return invalidOverride(trace, key);
  const segments = trace && key.length > 2048 ? [] : key.split("/");
  if (trace && (!segments.length || segments.length > 96 || segments.some(segment => !segment))) return invalidOverride(trace, key);
  let target = root;
  for (const [i, segment] of segments.entries()) {
    if (target.type === "ref") return { target, remaining: segments.slice(i).join("/") };
    if (target.id !== segment || (trace && target === root)) target = findNode(target, segment, trace?.visit);
    if (!target) return invalidOverride(trace, key);
  }
  return { target };
}

function applyDescendantOverride(key, override, destination, trace) {
  if (!destination) return;
  const { target, remaining } = destination;
  const patch = cloneKeepIds(override);
  if (trace) for (const prop of Object.keys(patch)) if (prop.startsWith(INTERNAL_PREFIX)) delete patch[prop];
  if (remaining !== undefined) {
    // Let the nested ref resolve its own component (and variant) when expanded.
    const descendants = target.descendants ?? {};
    trace?.reserve(descendants);
    const previous = Object.hasOwn(descendants, remaining) ? descendants[remaining] : undefined;
    const structural = value => value && typeof value === "object" && (value.type || Object.hasOwn(value, "children"));
    if (trace && previous !== undefined && (structural(previous) || structural(patch))) invalidOverride(trace, key);
    target.descendants = { ...descendants, [remaining]: patch.type ? patch : { ...previous, ...patch } };
    return;
  }
  if (trace && !patch.type && ["id", "ref"].some(key => Object.hasOwn(patch, key))) return invalidOverride(trace, key);
  if (patch.type || Object.hasOwn(patch, "children")) {
    if (patch.type && trace) patch.id ??= target.id;
    checkTree([patch.type ? patch : { ...target, ...patch }], trace ? node => checkId(node.id) : undefined, 1);
  }
  if (patch.type) {
    trace?.replaced.set(target, trace.replaced.get(target) ?? target.id);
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
  const values = Array.isArray(def.value) ? def.value.filter((entry) => entry && Object.hasOwn(entry, "value"))
    : [{ value: def.value, theme: undefined }];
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

/** Copy a subtree with variables substituted; collect unresolved names in missing. */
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
    if (!name || name.startsWith("$") || name === "__proto__") throw new PenError("invalid-edit", `invalid variable name: ${name}`);
    if (!def || typeof def !== "object" || Array.isArray(def)) {
      throw new PenError("invalid-edit", `variable "${name}" must be an object with type and value`);
    }
    if (!["color", "number", "string", "boolean"].includes(def.type)) {
      throw new PenError("invalid-edit", `variable "${name}" has unsupported type "${def.type}"`);
    }
    if (def.value === undefined) throw new PenError("invalid-edit", `variable "${name}" is missing value`);
    const entries = Array.isArray(def.value) ? def.value : [{ value: def.value }];
    for (const entry of entries) {
      if (!entry || !["string", "number", "boolean"].includes(typeof entry.value)) {
        throw new PenError("invalid-edit", `variable "${name}" needs a scalar value in each entry`);
      }
      const theme = entry.theme ?? {};
      if (typeof theme !== "object" || Array.isArray(theme)) {
        throw new PenError("invalid-edit", `variable "${name}" theme must be an object`);
      }
      for (const [axis, value] of Object.entries(theme)) {
        const prior = Object.hasOwn(themes, axis) ? themes[axis] : [];
        if (typeof value !== "string" || !Array.isArray(prior) || axis === "__proto__") {
          throw new PenError("invalid-edit", `variable "${name}" has an invalid theme axis "${axis}"`);
        }
        themes[axis] = [...new Set([...prior, value])];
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
export function materialize(doc, data, taken = new Set()) {
  checkTree([data]);
  const node = cloneKeepIds(data);
  const assign = (n) => {
    n.id = uniqueId(doc, taken);
    taken.add(n.id);
    for (const child of n.children ?? []) assign(child);
  };
  assign(node);
  return node;
}

export function insertNode(doc, parentPath, data, context = {}) {
  if (!data || typeof data !== "object") throw new PenError("invalid-edit", "Insert needs a node object");
  if (Array.isArray(data)) throw new PenError("invalid-edit", "Insert accepts a single node, not an array");
  validateSizing(data, "Insert");
  const parent = parentPath === "document" || parentPath === undefined
    ? doc
    : editParent(doc, parentPath);
  if (parent !== doc) {
    if (parent.type === "ref") throw new PenError("invalid-edit", "cannot add children inside a component instance; edit the component instead");
    if (!isContainer(parent)) throw new PenError("invalid-edit", `node type "${parent.type}" cannot have children`);
  }
  const type = data.type;
  if (type === "page") {
    if (parent !== doc) throw new PenError("invalid-edit", "pages can only be inserted into the document");
    if (doc.__flatCanvas) throw new PenError("invalid-edit", "a legacy flat .pen file can hold only one page");
    const page = materialize(doc, { type: "page", name: data.name ?? `Page ${doc.children.length + 1}`, ...data, children: data.children ?? [] }, context.taken);
    page.type = "page";
    doc.children.push(page);
    return page.id;
  }
  if (!type || !NODE_TYPES.has(type)) throw new PenError("invalid-edit", `unknown node type "${type}"`);
  if (parent === doc) throw new PenError("invalid-edit", "only pages can be direct children of the document");
  if (type === "ref") {
    if (!data.ref || typeof data.ref !== "string") throw new PenError("invalid-edit", "a ref node needs a ref id");
    const target = lookup(doc, data.ref);
    if (!target) throw new PenError("unresolved-ref-target", `ref target not found: ${data.ref}`);
    if (containsNode(target, parent)) throw new PenError("invalid-edit", "a component cannot contain an instance of itself");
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
  let scope;
  const hit = locatePath(doc, path, (root) => { scope = root; });
  if (hit.library) throw new PenError("invalid-edit", "imported library components are read-only; create an instance instead");
  if (hit.instance) {
    if (!scope || hit.instance.refNode.type !== "ref") throw new PenError("invalid-edit", "instance path into a non-instance node");
    if (hit.node.id === scope.id) throw new PenError("invalid-edit", "descendant id matches its instance root", { nodeId: path });
  }
  return scope ? { ...hit, scope } : hit;
}

function editParent(doc, path) {
  const hit = editTarget(doc, path);
  if (hit.instance) throw new PenError("invalid-edit", "cannot add children inside a component instance; edit the component instead");
  return hit.node;
}

export function updateNode(doc, path, data) {
  if (!data || typeof data !== "object") throw new PenError("invalid-edit", "Update needs an object");
  validateSizing(data, "Update");
  const hit = editTarget(doc, path);
  if (hit.isDocument) throw new PenError("invalid-edit", "cannot update the document root here; use SetVariables");
  if (data.children !== undefined) throw new PenError("invalid-edit", "Update cannot change children; use Replace for that");
  for (const forbidden of ["id", "type", "ref"]) {
    if (data[forbidden] !== undefined && String(data[forbidden]) !== String(hit.node[forbidden])) {
      throw new PenError("invalid-edit", `Update cannot change the "${forbidden}" property`);
    }
  }
  const patch = { ...data };
  delete patch.id;
  delete patch.type;
  delete patch.ref;
  if (hit.instance) {
    const { refNode, relPath } = hit.instance;
    const existing = refNode.descendants?.[relPath];
    const entry = existing && typeof existing === "object" && !Array.isArray(existing) ? { ...existing, ...patch } : patch;
    applyInstanceEdit(doc, hit, patch, entry);
    return;
  }
  Object.assign(hit.node, patch);
}

export function replaceNode(doc, path, data) {
  if (!data || typeof data !== "object") throw new PenError("invalid-edit", "Replace needs a node object");
  validateSizing(data, "Replace");
  const hit = editTarget(doc, path);
  if (hit.isDocument) throw new PenError("invalid-edit", "cannot replace the document");
  if (hit.instance) return replaceInstanceDescendant(doc, hit, data);
  const parent = hit.parent ?? doc;
  if ((parent === doc) !== (data.type === "page")) throw new PenError("invalid-edit", "only pages can be direct children of the document");
  const next = materialize(doc, data);
  if (next.type === "page") next.children ??= [];
  defaultChildren(parent)[hit.index] = next;
  return next.id;
}

function replaceInstanceDescendant(doc, hit, data) {
  const { scope } = hit;
  const id = data.id ?? hit.node.id;
  const next = { ...data, id, type: data.type || hit.node.type };
  const taken = new Set([scope.id]);
  // IDs live in the nearest instance's scope; the replaced subtree will be removed.
  walk(scope, (node) => {
    if (node === scope) return;
    if (node.id === hit.node.id) return false;
    taken.add(node.id);
  });
  checkTree([next], (node) => {
    if (node.id == null) return;
    checkId(node.id);
    if (taken.has(node.id)) throw new PenError("duplicate-node-id", `duplicate node id: ${node.id}`, { nodeId: node.id });
    taken.add(node.id);
  }, 1);
  const patch = cloneKeepIds(next);
  walk(patch, (node) => {
    if (node.id != null) return;
    node.id = uniqueId(null, taken);
    taken.add(node.id);
  });
  if (data.id == null) delete patch.id;
  applyInstanceEdit(doc, hit, patch);
  return id;
}

function applyInstanceEdit(doc, hit, patch, entry = patch) {
  const { refNode, relPath } = hit.instance;
  const id = patch.id ?? hit.node.id;
  const descendants = { ...refNode.descendants, [relPath]: entry };
  const draft = { ...refNode, descendants };
  const path = relPath.split("/");
  path[path.length - 1] = id;

  // Staging must produce the same scope as editing the selected layer in the current expanded tree.
  const expected = cloneKeepIds(hit.scope);
  applyDescendantOverride(hit.node.id, patch, overrideTarget(expected, hit.node.id, patch));
  let actual;
  const nodeId = `${refNode.id}/${relPath}`;
  const unsafe = () => new PenError("invalid-edit", "edit would redirect existing instance overrides", { nodeId });
  try {
    locateDescendant(doc, draft, path, (root) => { actual = root; });
  } catch (error) {
    if (error instanceof PenError && error.code === "node-not-found") throw unsafe();
    throw error;
  }
  if (!sameResolvedTree(actual, expected)) throw unsafe();
  refNode.descendants = descendants;
}

function sameResolvedTree(left, right, ordered = false) {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object" ||
      Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left).filter((key) => !key.startsWith(INTERNAL_PREFIX));
  const rightKeys = Object.keys(right).filter((key) => !key.startsWith(INTERNAL_PREFIX));
  // Override keys are applied in order. Other object field order is incidental.
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) =>
    (ordered ? key === rightKeys[index] : Object.hasOwn(right, key)) &&
    sameResolvedTree(left[key], right[key], key === "descendants"));
}

export function copyNode(doc, path, parentPath, override = {}, context = {}) {
  const source = resolvePath(doc, path);
  if (source.isDocument) throw new PenError("invalid-edit", "cannot copy the document");
  if (source.instance) throw new PenError("invalid-edit", "cannot copy a node inside a component instance; copy the instance instead");
  const node = source.node;
  const target = parentPath === undefined || parentPath === "document"
    ? (parentPath === "document" ? doc : source.parent ?? doc)
    : editParent(doc, parentPath);
  if (target !== doc && !isContainer(target)) throw new PenError("invalid-edit", `node type "${target.type}" cannot have children`);
  const extra = { ...override };
  delete extra.children;
  if (node.type === "page") {
    if (target !== doc) throw new PenError("invalid-edit", "pages can only be copied into the document");
    if (doc.__flatCanvas) throw new PenError("invalid-edit", "a legacy flat .pen file can hold only one page");
    const page = cloneKeepIds({ ...node, ...extra, type: "page", children: [] });
    page.id = uniqueId(doc, context.taken);
    page.children = cloneSubtreeWithNewIds(doc, node.children ?? [], context.taken);
    doc.children.push(page);
    return page.id;
  }
  if (target === doc) throw new PenError("invalid-edit", "only pages can be direct children of the document");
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
  if (typeof copy.type !== "string" || !copy.type || copy.type === "page") {
    throw new PenError("invalid-edit", "copy must remain a layer");
  }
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
  if (hit.isDocument) throw new PenError("invalid-edit", "cannot move the document");
  if (hit.instance) throw new PenError("invalid-edit", "nodes inside a component instance cannot be moved");
  const node = hit.node;
  const oldParent = hit.parent ?? doc;
  const sameParent = parentPath === undefined || parentPath === null;
  const newParent = sameParent ? oldParent : editParent(doc, parentPath);
  if (newParent !== doc && !isContainer(newParent)) {
    throw new PenError("invalid-edit", `node type "${newParent.type}" cannot have children`);
  }
  if (newParent !== doc && containsNode(node, newParent)) {
    throw new PenError("invalid-edit", "cannot move a node into its own subtree");
  }
  if (newParent === doc && node.type !== "page") throw new PenError("invalid-edit", "only pages can be children of the document");
  if (newParent !== doc && node.type === "page") throw new PenError("invalid-edit", "pages cannot be nested into nodes");
  const from = defaultChildren(oldParent);
  const at = from.indexOf(node);
  if (at >= 0) from.splice(at, 1);
  const to = defaultChildren(newParent);
  const target = index == null ? to.length : Math.max(0, Math.min(to.length, index));
  to.splice(target, 0, node);
}

export function deleteNode(doc, path) {
  const hit = editTarget(doc, path);
  if (hit.isDocument) throw new PenError("invalid-edit", "cannot delete the document");
  if (hit.instance) {
    // Deleting inside an instance is expressed as disabling the descendant.
    const { refNode, relPath } = hit.instance;
    const patch = { enabled: false };
    applyInstanceEdit(doc, hit, patch, { ...refNode.descendants?.[relPath], ...patch });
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
