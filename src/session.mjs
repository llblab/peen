// Document session: file IO, layout cache, screenshots and exports.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDocument, parseDocument, serializeDocument, findNode, lookup } from "./doc.mjs";
import { layoutDocument, findLayoutNode } from "./layout.mjs";
import { renderPageSvg } from "./svg.mjs";
import { rasterize, imagesToPdf, normalizeExportFormat } from "./raster.mjs";
import { renderHtmlPage } from "./html.mjs";
import { isSafeFileId, localAssetPath } from "./files.mjs";
import { imageMedia, previewImage } from "./media.mjs";

export class Session {
  constructor(options = {}) {
    this.inPath = options.inPath ? path.resolve(options.inPath) : null;
    this.outPath = options.outPath ? path.resolve(options.outPath) : null;
    this.doc = options.doc ?? createDocument();
    this.selection = options.selection ?? [];
    this.activePageId = options.activePageId ?? null;
    this.cache = null;
    this.dirty = false;
    this.assetCache = new Map();
    this.libraries = options.libraries ?? [];
    this.importWarnings = new Set();
    this.failedSnippets = new Map();
  }

  static open(options = {}) {
    const session = new Session({ outPath: options.outPath, selection: options.selection });
    if (options.inPath) {
      const file = path.resolve(options.inPath);
      const text = fs.readFileSync(file, "utf8");
      session.doc = parseDocument(text);
      session.inPath = file;
      for (const [id, rel] of Object.entries(session.doc.imports ?? {})) {
        try {
          session.loadLibrary(id, localAssetPath(session.docDir, rel));
        } catch (error) {
          session.importWarnings.add(`library ${id} not loaded: ${error.message}`);
        }
      }
    }
    session.activePageId = options.activePageId ?? session.doc.children?.[0]?.id ?? null;
    return session;
  }

  get docPath() {
    return this.outPath ?? this.inPath ?? path.join(process.cwd(), "design.pen");
  }

  get docDir() {
    return path.dirname(this.inPath ?? this.docPath);
  }

  invalidate() {
    this.cache = null;
    this.dirty = true;
  }

  /** Cached layout of the current document. */
  layout() {
    if (!this.cache) {
      const warnings = new Set(this.importWarnings);
      this.cache = { ...layoutDocument(this.doc, { warnings }), warnings };
    }
    return this.cache;
  }

  pages() {
    return this.layout().pages;
  }

  page(id) {
    return this.pages().find((p) => p.id === id) ?? null;
  }

  activePage() {
    return this.page(this.activePageId) ?? this.pages()[0] ?? null;
  }

  layoutFor(id) {
    const [rootId] = id.split("/", 1);
    const warnings = new Set(this.importWarnings);
    for (const page of this.doc.children) {
      if (page.id === rootId) return layoutDocument(this.doc, { warnings, pages: [page] });
      const branch = page.children.find((node) => node.id === rootId || findNode(node, rootId));
      if (branch) {
        // Canvas siblings are independently placed. Keep the whole branch so
        // nested layers retain their parent's layout and page-space bounds.
        return layoutDocument(this.doc, { warnings, pages: [{ ...page, children: [branch] }] });
      }
    }
    return { pages: [], warnings };
  }

  /** Resolve a list of ids to page or layer exports. A page exports whole. */
  targets(ids) {
    return ids.map((id) => {
      const { pages: [page], warnings } = this.layoutFor(id);
      if (page?.id === id) return { id, page, node: null, warnings };
      const node = page && findLayoutNode(page.root, id);
      if (node) return { id, page, node, warnings };
      if (!page && !lookup(this.doc, id)) throw new Error(`node not found: ${id}`);
      throw new Error(`node ${id} has no rendered content on any page`);
    });
  }

  resolveAsset(url, onProblem) {
    if (this.assetCache.has(url)) return this.assetCache.get(url);
    const media = imageMedia(this.docDir, url);
    const { uri, reason } = previewImage(media, true);
    if (!uri) {
      onProblem?.(reason);
      return null;
    }
    if (this.assetCache.size >= 16) this.assetCache.clear();
    if (!media.embedded) this.assetCache.set(url, uri);
    return uri;
  }

  /** SVG for one page or one node subtree. */
  isEmpty(target) {
    return !target.node && (target.page.root.children ?? []).length === 0;
  }

  svgFor(target, options = {}) {
    const scale = options.scale ?? 1;
    const warnings = options.warnings ?? new Set();
    for (const warning of target.warnings ?? this.importWarnings) warnings.add(warning);
    const resolveAsset = this.resolveAsset.bind(this);
    if (!target.node) {
      const { svg } = renderPageSvg(target.page, { scale, warnings, resolveAsset });
      return { svg, width: target.page.width, height: target.page.height };
    }
    const ln = target.node;
    const pseudo = {
      root: { children: [{ ...ln, x: 0, y: 0 }] },
      width: Math.max(1, Math.ceil(ln.width)),
      height: Math.max(1, Math.ceil(ln.height)),
    };
    const { svg } = renderPageSvg(pseudo, { scale, warnings, resolveAsset });
    return { svg, width: pseudo.width, height: pseudo.height };
  }

  async screenshot(ids, options = {}) {
    const warnings = options.warnings ?? new Set();
    const targets = this.targets(ids);
    const shots = [];
    for (const target of targets) {
      if (this.isEmpty(target)) {
        warnings.add(`skipped empty node ${target.id}`);
        continue;
      }
      const { svg, width, height } = this.svgFor(target, { scale: options.scale ?? 1, warnings });
      if (width * height <= 0) {
        warnings.add(`skipped empty node ${target.id}`);
        continue;
      }
      const png = await rasterize(svg, "png");
      shots.push({ id: target.id, png, width, height });
    }
    return shots;
  }

  async exportNodes(ids, format, outputPath, options = {}) {
    const warnings = options.warnings ?? new Set();
    const normalized = normalizeExportFormat(format);
    const scale = options.scale ?? 2;
    const quality = options.quality ?? 90;
    const written = [];
    if (!Number.isFinite(scale) || scale <= 0) throw new Error("export scale must be positive");
    const outputFile = options.outputFile ? path.resolve(outputPath) : null;

    if (normalized.startsWith("html")) {
      const targets = this.targets(ids);
      const html = renderHtmlPage(targets, {
        mode: normalized === "html-tailwind" ? "tailwind" : "css",
        docDir: this.docDir,
        resolveAsset: this.resolveAsset.bind(this),
        includeLayerNames: options.includeLayerNames ?? true,
        includeLayerIds: options.includeLayerIds ?? false,
        scaffold: options.includeHtmlScaffold ?? true,
        warnings,
      });
      const file = path.resolve(outputPath ?? "export.html");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, html);
      written.push(file);
      return written;
    }

    if (normalized === "pdf") {
      const dir = outputFile ? path.dirname(outputFile) : path.resolve(outputPath ?? ".");
      fs.mkdirSync(dir, { recursive: true });
      const pages = [];
      for (const target of this.targets(ids)) {
        const { svg, width, height } = this.svgFor(target, { scale, warnings });
        if (!width || !height) {
          warnings.add(`skipped empty node ${target.id}`);
          continue;
        }
        const jpeg = await rasterize(svg, "jpeg", quality);
        const meta = await import("sharp").then((m) => m.default(jpeg).metadata());
        pages.push({
          data: jpeg,
          width,
          height,
          pixelWidth: meta.width,
          pixelHeight: meta.height,
        });
      }
      if (!pages.length) throw new Error("nothing to export");
      const pdf = imagesToPdf(pages);
      const file = outputFile ?? path.join(dir, "export.pdf");
      fs.writeFileSync(file, pdf);
      written.push(file);
      return written;
    }

    if (outputFile && ids.length !== 1) throw new Error("a single export file requires exactly one target");
    const dir = outputFile ? path.dirname(outputFile) : path.resolve(outputPath ?? ".");
    fs.mkdirSync(dir, { recursive: true });
    const ext = normalized;
    for (const target of this.targets(ids)) {
      if (this.isEmpty(target)) {
        warnings.add(`skipped empty node ${target.id}`);
        continue;
      }
      const { svg, width, height } = this.svgFor(target, { scale: normalized === "svg" ? 1 : scale, warnings });
      if (!width || !height) {
        warnings.add(`skipped empty node ${target.id}`);
        continue;
      }
      if (!outputFile && !isSafeFileId(target.id)) throw new Error(`cannot use invalid node id as an export filename: ${target.id}`);
      const file = outputFile ?? path.join(dir, `${target.id}.${ext}`);
      if (normalized === "svg") fs.writeFileSync(file, svg);
      else fs.writeFileSync(file, await rasterize(svg, normalized, quality));
      written.push(file);
    }
    if (!written.length) throw new Error("nothing to export: the selected nodes are empty");
    return written;
  }

  async save({ exclusive = false } = {}) {
    const target = this.outPath ?? this.inPath;
    if (!target) throw new Error("no output path: pass --out or --in");
    const data = serializeDocument(this.doc);
    const directory = path.dirname(target);
    await fsp.mkdir(directory, { recursive: true });
    const tmp = await fsp.mkdtemp(path.join(directory, ".peen-save-"));
    try {
      const file = path.join(tmp, "document.pen");
      await fsp.writeFile(file, data, { mode: 0o600 });
      if (exclusive) await fsp.link(file, target);
      else await fsp.rename(file, target);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
    this.outPath = target;
    this.dirty = false;
    return target;
  }

  appState() {
    const pages = this.pages();
    const activeId = this.activePage()?.id ?? pages[0]?.id;
    return {
      documents: [
        {
          uri: this.outPath ?? this.inPath ?? null,
          name: path.basename(this.outPath ?? this.inPath ?? "Untitled.pen"),
          format: "pen",
          editable: true,
          pages: pages.map((p) => ({ id: p.id, name: p.name, isActive: p.id === activeId })),
          variables: this.doc.variables ? Object.keys(this.doc.variables) : [],
          libraries: this.libraries.map((lib) => ({ id: lib.id, uri: lib.uri })),
        },
      ],
      capabilities: {
        Execute: "available",
        TakeScreenshot: "available",
        Export: ["png", "jpeg", "webp", "pdf", "svg", "html-css", "html-tailwind"],
        Generate: "unavailable (no image generation service configured)",
        Comments: "unavailable",
        Browser: "unavailable",
      },
      warnings: [...this.layout().warnings],
    };
  }

  // ------------------------------------------------------------- libraries

  importLibrary(spec) {
    if (typeof spec !== "string" || !spec) throw new Error("pass the path to a local .pen library");
    const selected = spec.startsWith("file://") ? fileURLToPath(spec) : spec;
    const rel = path.relative(this.docDir, path.resolve(this.docDir, selected)).split(path.sep).join("/");
    const file = localAssetPath(this.docDir, rel);
    const id = `lib_${path.basename(file, ".pen").replace(/[^\w.-]/g, "_")}`;
    const entry = this.loadLibrary(id, file);
    this.doc.imports = { ...(this.doc.imports ?? {}), [id]: rel };
    this.invalidate();
    return entry;
  }

  loadLibrary(id, file) {
    if (!/^[\w.-]{1,128}$/.test(id) || id === "__proto__") throw new Error("invalid library alias");
    if (path.extname(file) !== ".pen") throw new Error("a library must be a local .pen file");
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error("library must be a regular file up to 16 MB");
    const current = this.libraries.find((lib) => lib.id === id);
    if (current && current.uri !== file) throw new Error(`library alias already in use: ${id}`);
    const libDoc = parseDocument(fs.readFileSync(file, "utf8"));
    const all = new Map();
    const walk = (node) => {
      all.set(node.id, node);
      for (const child of node.children ?? []) walk(child);
    };
    for (const page of libDoc.children) for (const node of page.children) walk(node);
    const namespace = (node) => {
      if (typeof node === "string" && node.startsWith("$") && Object.hasOwn(libDoc.variables ?? {}, node.slice(1))) return `$${id}:${node.slice(1)}`;
      if (Array.isArray(node)) return node.map(namespace);
      if (!node || typeof node !== "object") return node;
      return Object.fromEntries(Object.entries(node).map(([key, value]) => [key,
        key === "ref" && typeof value === "string" && all.has(value) ? `${id}:${value}` : namespace(value)]));
    };
    const components = [...all.values()].filter((node) => node.reusable || node.type === "variants");
    const nodes = Object.fromEntries(components.map((node) => [`${id}:${node.id}`, namespace(node)]));
    const variables = Object.fromEntries(Object.entries(libDoc.variables ?? {}).map(([name, value]) => [`${id}:${name}`, namespace(value)]));
    this.doc.__libraries ??= { nodes: {}, variables: {} };
    for (const key of current?.nodes ?? []) delete this.doc.__libraries.nodes[key];
    for (const key of current?.variables ?? []) delete this.doc.__libraries.variables[key];
    Object.assign(this.doc.__libraries.nodes, nodes);
    Object.assign(this.doc.__libraries.variables, variables);
    const entry = { id, uri: file, nodes: Object.keys(nodes), variables: Object.keys(variables) };
    this.libraries = [...this.libraries.filter((lib) => lib.id !== id), entry];
    return entry;
  }

  removeLibrary(id) {
    const entry = this.libraries.find((lib) => lib.id === id);
    if (!entry) throw new Error(`library not imported: ${id}`);
    const used = (node) => node?.ref?.startsWith?.(`${id}:`) || (node.children ?? []).some(used);
    if (used(this.doc)) throw new Error(`remove or replace the instances from ${id} before removing the library`);
    for (const nodeId of entry.nodes) delete this.doc.__libraries?.nodes?.[nodeId];
    for (const key of entry.variables) delete this.doc.__libraries?.variables?.[key];
    if (this.doc.imports) delete this.doc.imports[id];
    this.libraries = this.libraries.filter((lib) => lib.id !== id);
    this.invalidate();
    return entry;
  }

  listLibraries() {
    return this.libraries.map((lib) => ({
      id: lib.id,
      uri: lib.uri,
      components: lib.nodes,
    }));
  }
}

