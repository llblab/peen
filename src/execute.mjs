// Execute document edits transactionally in a fresh QuickJS/Wasm runtime.
import { runGuest } from "./guest.mjs";
import fs from "node:fs";
import path from "node:path";
import {
  copyNode, deleteNode, insertNode, moveNode, replaceNode, resolvePath, setVariables,
  variableValue, lookup, stripInternal, expandNode, themeContext, updateNode,
} from "./doc.mjs";
import { localAssetPath } from "./files.mjs";
import { findLayoutNode } from "./layout.mjs";

const DEFAULT_TIMEOUT_MS = 15000;

const COMMON = ["id", "type", "name", "context", "theme", "enabled", "opacity", "flipX", "flipY",
  "layoutPosition", "metadata", "rotation", "x", "y", "width", "height", "reusable", "children"];
const GRAPHICS = ["fill", "effect", "stroke", "strokeWidth", "strokeLinecap", "strokeLinejoin", "strokeAlignment", "strokeDash"];
const LAYOUT = ["layout", "gap", "padding", "justifyContent", "alignItems", "clip", "placeholder", "slot"];
const TEXT = ["content", "fontFamily", "fontSize", "fontWeight", "letterSpacing", "fontStyle", "underline",
  "lineHeight", "textAlign", "textAlignVertical", "strikethrough", "href", "textGrowth"];

const PROPS = {
  page: [...COMMON],
  frame: [...COMMON, ...GRAPHICS, ...LAYOUT, "cornerRadius"],
  variants: [...COMMON, ...GRAPHICS, ...LAYOUT, "cornerRadius"],
  group: [...COMMON, ...GRAPHICS],
  rectangle: [...COMMON, ...GRAPHICS, "cornerRadius"],
  ellipse: [...COMMON, ...GRAPHICS, "innerRadius", "startAngle", "sweepAngle"],
  path: [...COMMON, ...GRAPHICS, "fillRule", "geometry", "viewBox"],
  polygon: [...COMMON, ...GRAPHICS, "polygonCount", "cornerRadius"],
  text: [...COMMON, ...GRAPHICS, ...TEXT],
  note: [...COMMON, "content", "color", "cornerRadius"],
  icon: [...COMMON, ...GRAPHICS, "library", "icon", "weight"],
  script: [...COMMON, ...LAYOUT, "scriptUri", "inputs"],
  browser: [...COMMON, ...GRAPHICS, "url", "deviceId", "zoom", "scrollX", "scrollY", "cornerRadius"],
  ref: [...COMMON, "ref", "variant", "descendants"],
};

const CONTAINERS = new Set(["page", "frame", "group", "variants"]);

function checkNodeShape(data, warn, via) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`${via}: expected a node object`);
  }
  const type = data.type;
  if (!type) throw new Error(`${via}: the node needs a "type"`);
  const allowed = PROPS[type];
  if (!allowed) throw new Error(`${via}: unknown node type "${type}"`);
  for (const key of Object.keys(data)) {
    if (key.startsWith("__")) continue;
    if (!allowed.includes(key)) {
      if (key === "margin") throw new Error(`${via}: "margin" is not supported; use padding on the parent`);
      warn(`unknown property "${key}" on a ${type} node is ignored`);
    }
  }
  for (const axis of ["width", "height"]) {
    const value = data[axis];
    if (typeof value === "string" && /%|vh|vw|calc\(/.test(value)) {
      throw new Error(`${via}: ${axis} "${value}" is not supported; use a number, fill_container or fit_content`);
    }
  }
  if (data.alignItems && !["start", "center", "end"].includes(data.alignItems)) {
    throw new Error(`${via}: alignItems "${data.alignItems}" is not supported`);
  }
  if (data.layout && data.layout !== "none" && !CONTAINERS.has(type)) {
    throw new Error(`${via}: "layout" is only supported on frames, groups and variants`);
  }
  return true;
}

function checkUpdate(data, type, warn) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Update: expected an object");
  const allowed = PROPS[type] ?? [];
  for (const key of Object.keys(data)) {
    if (key.startsWith("__")) continue;
    if (!allowed.includes(key) && key !== "id" && key !== "type") {
      if (key === "margin") throw new Error('Update: "margin" is not supported; use padding on the parent');
      warn(`unknown property "${key}" on a ${type} node is ignored`);
    }
  }
  for (const axis of ["width", "height"]) {
    const value = data[axis];
    if (typeof value === "string" && /%|vh|vw|calc\(/.test(value)) {
      throw new Error(`Update: ${axis} "${value}" is not supported; use a number, fill_container or fit_content`);
    }
  }
}

function countNodes(node) {
  if (!node || typeof node !== "object") return 0;
  return 1 + (node.children ?? []).reduce((sum, child) => sum + countNodes(child), 0);
}

function safeJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export class Run {
  constructor(session, options = {}) {
    this.session = session;
    this.doc = session.doc;
    this.allowFiles = options.allowFiles === true;
    this.allowScreenshots = options.allowScreenshots !== false;
    this.timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    this.retryId = options.retryId;
    this.warnings = new Set();
    this.printed = [];
    this.shots = [];
    this.exports = [];
    this.pending = [];
    this.wroteAssets = [];
    this.names = new Map();
    this.created = 0;
    this.context = { taken: new Set() };
  }

  warn(message) {
    this.warnings.add(message);
  }

  touch() {
    this.session.invalidate();
  }

  requireFiles() {
    if (!this.allowFiles) throw new Error("file tools are disabled for this script; use peen render for exports");
  }

  assetPath(rel) {
    this.requireFiles();
    const allowed = [".glsl", ".frag", ".js", ".mjs", ".json", ".svg", ".txt", ".css", ".html"];
    const file = localAssetPath(this.session.docDir, rel);
    if (!allowed.includes(path.extname(file).toLowerCase())) throw new Error(`unsupported asset type: ${rel}`);
    return file;
  }

  buildApi() {
    const run = this;
    const doc = this.doc;
    const session = this.session;
    const documentNode = { id: "document", type: "document" };

    const api = {
      document: documentNode,
      Insert(parent, data) {
        if (parent === doc || (parent && typeof parent === "object" && parent.id === "document")) {
          if (!data || data.type !== "page") throw new Error("only pages can be inserted into the document");
          checkNodeShape(data, run.warn.bind(run), "Insert");
          const id = insertNode(doc, "document", data, run.context);
          run.touch();
          run.created += countNodes(data);
          if (data.name) run.names.set(data.name, id);
          return id;
        }
        checkNodeShape(data, run.warn.bind(run), "Insert");
        const id = insertNode(doc, parent, data, run.context);
        run.touch();
        run.created += countNodes(data);
        if (data.name) run.names.set(data.name, id);
        return id;
      },
      Copy(source, parent, data = {}) {
        if (data && typeof data === "object") checkNodeShape({ ...data, type: data.type ?? "frame" }, () => {}, "Copy");
        const id = copyNode(doc, source, parent ?? undefined, { ...data }, run.context);
        run.touch();
        const node = lookup(doc, id);
        run.created += countNodes(node ?? {});
        if (data.name) run.names.set(data.name, id);
        else if (node?.name) run.names.set(node.name, id);
        return id;
      },
      Update(target, data) {
        const hit = resolvePath(doc, target);
        const type = hit.node.type;
        checkUpdate(data, type, run.warn.bind(run));
        for (const key of Object.keys(data)) {
          if (key === "children") throw new Error('Update cannot change "children"; use Replace');
          if (["id", "type", "ref"].includes(key) && String(data[key]) !== String(hit.node[key] ?? "")) {
            throw new Error(`Update cannot change the "${key}" property`);
          }
        }
        updateNode(doc, target, data);
        run.touch();
      },
      Replace(target, data) {
        checkNodeShape(data, run.warn.bind(run), "Replace");
        const id = replaceNode(doc, target, data);
        run.touch();
        run.created += 1;
        if (data.name) run.names.set(data.name, id);
        return id;
      },
      Move(target, parent, index) {
        moveNode(doc, target, parent, index);
        run.touch();
      },
      Delete(target) {
        deleteNode(doc, target);
        run.touch();
      },
      SetVariables(variables, replace = false) {
        setVariables(doc, variables, replace);
        run.touch();
      },
      GetVariables() {
        return stripInternal({ variables: doc.variables ?? {}, themes: doc.themes ?? {} });
      },
      Pages() {
        const activeId = session.activePage()?.id;
        return (doc.children ?? []).map((page) => ({
          id: page.id,
          name: page.name,
          isActive: page.id === activeId,
        }));
      },
      Selection() {
        return (session.selection ?? []).map((id) => {
          const node = lookup(doc, id);
          return { id, type: node?.type ?? "unknown", name: node?.name };
        });
      },
      Get(...args) {
        return getImpl(run, ...args);
      },
      FindEmptySpace(nodeId, input = {}) {
        return findEmptySpace(session, nodeId, input);
      },
      Print(...values) {
        run.printed.push(values.map((value) => (typeof value === "string" ? value : safeJson(value))).join(" "));
      },
      TakeScreenshot(nodeIds) {
        if (!run.allowScreenshots) throw new Error("use peen render after saving the edited document");
        if (!Array.isArray(nodeIds)) throw new Error("TakeScreenshot expects an array of node ids");
        run.pending.push(async () => {
          const shots = await session.screenshot(nodeIds, { warnings: run.warnings });
          run.shots.push(...shots);
        });
      },
      Export(nodeIds, format, outputPath, options = {}) {
        run.requireFiles();
        if (!Array.isArray(nodeIds)) throw new Error("Export expects an array of node ids");
        run.pending.push(async () => {
          const files = await session.exportNodes(nodeIds, format, outputPath, { ...options, outputFile: false, warnings: run.warnings });
          run.exports.push(...files);
        });
      },
      Generate(type) {
        throw new Error(`Generate("${type}") needs an image service, which peen does not ship. ` +
          'Save an image next to the .pen file and use an image fill ({type:"image",url:"./images/hero.png"}) instead.');
      },
      ReadAsset(rel) {
        const file = run.assetPath(rel);
        if (!fs.existsSync(file)) throw new Error(`asset not found: ${rel}`);
        if (fs.statSync(file).size > 1024 * 1024) throw new Error(`asset is larger than 1 MB: ${rel}`);
        return fs.readFileSync(file, "utf8");
      },
      WriteAsset(rel, content) {
        const file = run.assetPath(rel);
        if (typeof content !== "string") throw new Error("WriteAsset content must be a string");
        if (Buffer.byteLength(content) > 1024 * 1024) throw new Error("asset content is larger than 1 MB");
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
        run.wroteAssets.push(file);
      },
      EditAsset(rel, edits) {
        const file = run.assetPath(rel);
        if (!fs.existsSync(file)) throw new Error(`asset not found: ${rel}`);
        if (fs.statSync(file).size > 1024 * 1024) throw new Error(`asset is larger than 1 MB: ${rel}`);
        let text = fs.readFileSync(file, "utf8");
        if (!Array.isArray(edits) || !edits.length) throw new Error("EditAsset expects a non-empty edits array");
        for (const edit of edits) {
          if (!edit || typeof edit.find !== "string" || typeof edit.replace !== "string") {
            throw new Error("each edit needs a string find and replace");
          }
          const occurrences = text.split(edit.find).length - 1;
          if (occurrences === 0) throw new Error(`EditAsset: "${edit.find}" was not found in ${rel}`);
          if (occurrences > 1 && !edit.all) {
            throw new Error(`EditAsset: "${edit.find}" matches ${occurrences} times in ${rel}; pass all: true`);
          }
          text = edit.all ? text.split(edit.find).join(edit.replace) : text.replace(edit.find, edit.replace);
        }
        fs.writeFileSync(file, text);
      },
    };
    return api;
  }

  async execute(input) {
    const session = this.session;
    const before = structuredClone(this.doc);
    const wasDirty = session.dirty;
    try {
      const globals = await runGuest(input, { api: this.buildApi(), globals: session.globals, timeout: this.timeout });
      for (const job of this.pending) await job();
      session.globals = globals;
      if (this.retryId) session.failedSnippets.delete(this.retryId);
    } catch (error) {
      session.doc = before;
      session.cache = null;
      session.dirty = wasDirty;
      const editId = this.retryId ?? Math.random().toString(36).slice(2, 10);
      if (session.failedSnippets.size >= 16 && !session.failedSnippets.has(editId)) {
        session.failedSnippets.delete(session.failedSnippets.keys().next().value);
      }
      session.failedSnippets.set(editId, { patched: input });
      const message = error?.message === "interrupted" ? "JavaScript execution timed out" : error?.message ?? String(error);
      const err = new Error(`${message} [editId: ${editId}]`);
      err.editId = editId;
      throw err;
    }
    return this.renderResponse();
  }

  renderResponse() {
    const lines = [...this.printed];
    if (this.exports.length) {
      lines.push("Exported files:");
      for (const file of this.exports) lines.push(`- ${file}`);
    }
    if (this.wroteAssets.length) {
      lines.push("Written files:");
      for (const file of this.wroteAssets) lines.push(`- ${file}`);
    }
    if (this.warnings.size) {
      lines.push("Warnings:");
      for (const warning of this.warnings) lines.push(`- ${warning}`);
    }
    if (this.names.size) {
      lines.push("Nodes:");
      for (const [name, id] of this.names) lines.push(`- ${name} = ${id}`);
    }
    if (!lines.length) {
      lines.push(this.created ? `Created ${this.created} node${this.created === 1 ? "" : "s"}.` : "Done.");
    }
    return {
      text: lines.join("\n"),
      images: this.shots.map((shot) => ({ id: shot.id, data: shot.png, mimeType: "image/png" })),
      warnings: [...this.warnings],
      names: [...this.names].map(([name, id]) => ({ name, id })),
    };
  }
}

// ------------------------------------------------------------------- reading

function prepareRead(doc) {
  const pageOf = new Map();
  const themeOf = new Map();
  const walk = (node, pageId, theme) => {
    if (!node || typeof node !== "object") return;
    const local = themeContext(theme, node.theme);
    pageOf.set(node, pageId);
    themeOf.set(node, local);
    for (const child of node.children ?? []) walk(child, node.type === "page" ? node.id : pageId, local);
  };
  for (const page of doc.children ?? []) walk(page, page.id, {});
  return { pageOf, themeOf };
}

function readNode(doc, node, options, pageOf, themeOf) {
  const depth = options.depth ?? Infinity;
  const theme = themeOf.get(node) ?? {};
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("__")) continue;
    if (key === "children") continue;
    out[key] = options.resolveVars ? resolveValueDeep(doc, value, theme) : value;
  }
  let children = node.children ?? [];
  if (options.resolveInstances && node.type === "ref") {
    const expanded = expandNode(doc, node);
    const prefix = (tree, root) => {
      for (const child of tree.children ?? []) {
        child.id = `${root.id}/${child.id}`;
        prefix(child, root);
      }
    };
    prefix(expanded, node);
    children = expanded.children ?? [];
  }
  if (children.length) {
    if (depth <= 0) out.children = ["..."];
    else {
      out.children = children.map((child) => readNode(doc, child, { ...options, depth: depth - 1 }, pageOf, themeOf));
    }
  }
  return out;
}

function resolveValueDeep(doc, value, theme) {
  if (typeof value === "string" && value.startsWith("$")) {
    const resolved = variableValue(doc, value.slice(1), theme);
    return resolved === undefined ? value : resolved;
  }
  if (Array.isArray(value)) return value.map((entry) => resolveValueDeep(doc, entry, theme));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = resolveValueDeep(doc, entry, theme);
    return out;
  }
  return value;
}

function getImpl(run, ...args) {
  const doc = run.doc;
  const session = run.session;
  let path = null;
  let visit = null;
  let options = {};
  for (const arg of args) {
    if (typeof arg === "string") path = arg;
    else if (typeof arg === "function") visit = arg;
    else if (arg && typeof arg === "object") options = arg;
  }
  if (!path && !visit) throw new Error("Get needs a node id or a visit function");
  const { pageOf, themeOf } = prepareRead(doc);
  const resolveVars = options.resolveVariables === true;
  const depth = options.depth ?? Infinity;

  if (path && !visit) {
    const node = resolvePath(doc, path).node;
    return readNode(doc, node, { depth, resolveVars, resolveInstances: options.resolveInstances }, pageOf, themeOf);
  }

  const results = [];
  const walkRead = (node, parentCtx, index) => {
    if (!node || typeof node !== "object") return;
    const pageId = pageOf.get(node) ?? (node.type === "page" ? node.id : null);
    const ln = pageId ? findLayoutNode(session.page(pageId)?.root, node.id) : null;
    const readable = resolveVars ? readNode(doc, node, { depth: 0, resolveVars: true }, pageOf, themeOf) : node;
    const ctx = {
      node: readable,
      page: pageId,
      parentCtx: parentCtx ?? undefined,
      depth: parentCtx ? parentCtx.depth + 1 : 0,
      index: index ?? 0,
      bounds: ln ? { x: ln.absX, y: ln.absY, width: ln.width, height: ln.height } : { x: 0, y: 0, width: 0, height: 0 },
      problems: ln?.problemsKey ? undefined : session.page(pageId)?.problems?.get(node.id),
      skipChildren() {
        this.__skip = true;
      },
    };
    const value = visit(readable, ctx);
    if (value !== undefined) results.push(value);
    if (ctx.__skip) return;
    const kids = options.resolveInstances && node.type === "ref" ? (expandNode(doc, node).children ?? []) : node.children ?? [];
    for (const [i, child] of kids.entries()) walkRead(child, ctx, i);
    void themeOf;
  };
  if (!path) {
    for (const page of doc.children ?? []) walkRead(page, null, doc.children.indexOf(page));
    return results;
  }
  const root = resolvePath(doc, path).node;
  walkRead(root, null, 0);
  return results;
}

function findEmptySpace(session, nodeId, input) {
  const width = Number(input?.width);
  const height = Number(input?.height);
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error("FindEmptySpace needs numeric width and height");
  }
  const direction = input.direction ?? "right";
  const padding = Number(input.padding ?? 0);
  const hit = resolvePath(session.doc, nodeId);
  const node = hit.node;
  if (node.type === "page") {
    const page = session.page(node.id);
    if (!page || !page.root.children.length) return { x: 0, y: 0, parentId: node.id };
    const boxes = page.root.children.map((child) => ({ x: child.x, y: child.y, w: child.width, h: child.height }));
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.w));
    const maxY = Math.max(...boxes.map((b) => b.y + b.h));
    if (direction === "left") return { x: minX - padding - width, y: minY, parentId: node.id };
    if (direction === "top") return { x: minX, y: minY - padding - height, parentId: node.id };
    if (direction === "bottom") return { x: minX, y: maxY + padding, parentId: node.id };
    return { x: maxX + padding, y: minY, parentId: node.id };
  }
  const parentId = hit.parent?.id ?? findParentId(session.doc, node.id);
  const x = Number(node.x) || 0;
  const y = Number(node.y) || 0;
  const w = Number(node.width) || 0;
  const h = Number(node.height) || 0;
  if (direction === "left") return { x: x - padding - width, y, parentId };
  if (direction === "top") return { x, y: y - padding - height, parentId };
  if (direction === "bottom") return { x, y: y + h + padding, parentId };
  return { x: x + w + padding, y, parentId };
}

function findParentId(doc, id) {
  const stack = [doc];
  while (stack.length) {
    const node = stack.pop();
    for (const child of node.children ?? []) {
      if (child.id === id) return node.id;
      stack.push(child);
    }
  }
  return doc.children?.[0]?.id;
}

export function createRunner(session, options = {}) {
  let tail = Promise.resolve();
  return (args = {}) => {
    const result = tail.then(() => run(args));
    tail = result.catch(() => {});
    return result;
  };

  async function run(args) {
    let snippet = args.input;
    let retryId;
    if (Array.isArray(args.edits) && args.edits.length) {
      if (snippet !== undefined) throw new Error("pass either input or edits, not both");
      retryId = args.editId;
      const failed = session.failedSnippets.get(args.editId);
      if (!failed) throw new Error(`unknown editId "${args.editId}": use the editId printed by a failed execute call`);
      let patched = failed.patched;
      for (const edit of args.edits) {
        if (!edit || typeof edit.find !== "string" || !edit.find || typeof edit.replace !== "string") {
          throw new Error("each edit needs non-empty find text and a replacement string");
        }
        if (patched.split(edit.find).length !== 2) throw new Error(`edit "${edit.find}" must match exactly once`);
        patched = patched.replace(edit.find, () => edit.replace);
      }
      snippet = patched;
    }
    if (typeof snippet !== "string" || !snippet.trim()) {
      throw new Error("execute needs a JavaScript snippet in `input` (or `edits` together with `editId`)");
    }
    return new Run(session, { ...options, retryId }).execute(snippet);
  }
}
