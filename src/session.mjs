// Document session: file IO, layout cache, screenshots and exports.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDocument, parseDocument, serializeDocument, findNode, lookup } from "./doc.mjs";
import { layoutDocument, layoutFor, findLayoutNode } from "./layout.mjs";
import { attachLibrary, checkLibraryAlias } from "./libraries.mjs";
import { PenError, reportWarning } from "./diagnostics.mjs";
import { renderPageSvg } from "./svg.mjs";
import { rasterize, imagesToPdf, normalizeExportFormat, IMAGE_FORMATS, HTML_FORMATS } from "./raster.mjs";
import { renderHtmlPage } from "./html.mjs";
import { isSafeFileId, localAssetPath } from "./files.mjs";
import { imageMedia, previewImage } from "./media.mjs";

export class Session {
  #assetReader = null;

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

  static from(input, { activePageId, selection, libraries, readAsset } = {}) {
    const doc = input === undefined ? createDocument() : parseDocument(input);
    const session = new Session({ doc, selection, activePageId: activePageId ?? doc.children[0]?.id });
    session.#assetReader = readAsset ?? (() => undefined);
    for (const [id, source] of Object.entries(libraries ?? {})) {
      session.libraries.push({ ...attachLibrary(doc, id, source), uri: null });
    }
    for (const id of Object.keys(doc.imports ?? {})) {
      if (!session.libraries.some((library) => library.id === id)) {
        session.importWarnings.add(`library ${id} not loaded: no document supplied`);
      }
    }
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

  layoutFor(id, options = {}) {
    return layoutFor(this.doc, id, { ...options, warnings: new Set(this.importWarnings) });
  }

  /** Resolve a list of ids to page or layer exports. A page exports whole. */
  targets(ids, options = {}) {
    return ids.map((id) => {
      const { pages: [page], warnings } = this.layoutFor(id, options);
      if (page?.id === id) return { id, page, node: null, warnings };
      const node = page && findLayoutNode(page.root, id);
      if (node) return { id, page, node, warnings };
      if (!page && !lookup(this.doc, id)) throw new PenError("node-not-found", `node not found: ${id}`, { nodeId: id });
      throw new PenError("node-not-rendered", `node ${id} has no rendered content on any page`, { nodeId: id });
    });
  }

  imageMedia(url) {
    return imageMedia(this.#assetReader === null ? this.docDir : null, url, this.#assetReader);
  }

  resolveAsset(url, onProblem) {
    if (this.assetCache.has(url)) return this.assetCache.get(url);
    const media = this.imageMedia(url);
    const { uri, reason } = previewImage(media, true);
    if (!uri) {
      onProblem?.(reason);
      return null;
    }
    if (this.assetCache.size >= 16) this.assetCache.clear();
    if (!media.embedded && !this.#assetReader) this.assetCache.set(url, uri);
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
    const renderOptions = { scale, warnings, resolveAsset: this.resolveAsset.bind(this), onDiagnostic: options.onDiagnostic };
    if (!target.node) {
      const { svg } = renderPageSvg(target.page, renderOptions);
      return { svg, width: target.page.width, height: target.page.height };
    }
    const ln = target.node;
    const pseudo = {
      root: { children: [{ ...ln, x: 0, y: 0 }] },
      width: Math.max(1, Math.ceil(ln.width)),
      height: Math.max(1, Math.ceil(ln.height)),
    };
    const { svg } = renderPageSvg(pseudo, renderOptions);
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

  async renderNodes(ids, format, options = {}) {
    const warnings = options.warnings ?? new Set();
    const outputs = [];
    for await (const artifact of this.#render(ids, normalizeExportFormat(format), { ...options, warnings })) outputs.push(artifact);
    return { outputs, warnings };
  }

  async *#render(ids, format, options) {
    const { scale = 2, quality = 90, warnings, onDiagnostic } = options;
    if (!Number.isFinite(scale) || scale <= 0) throw new PenError("invalid-scale", "export scale must be positive");
    const html = HTML_FORMATS.has(format);
    if (!html && !IMAGE_FORMATS.has(format)) throw new PenError("unsupported-format", `unsupported render format: ${format}`);
    for (const warning of this.importWarnings) reportWarning(options, "library-unavailable", warning);
    const targets = this.targets(ids, options);
    if (html) {
      for (const target of targets) for (const warning of target.warnings) warnings.add(warning);
      const data = renderHtmlPage(targets, {
        mode: format === "html-tailwind" ? "tailwind" : "css",
        resolveAsset: this.resolveAsset.bind(this),
        includeLayerNames: options.includeLayerNames ?? true,
        includeLayerIds: options.includeLayerIds ?? false,
        scaffold: options.includeHtmlScaffold ?? true,
        warnings, onDiagnostic,
      });
      yield { id: null, format, data };
      return;
    }
    const pdf = format === "pdf";
    const pages = [];
    let produced = false;
    for (const target of targets) {
      const svgOptions = { scale: format === "svg" ? 1 : scale, warnings, onDiagnostic };
      const rendered = pdf || !this.isEmpty(target) ? this.svgFor(target, svgOptions) : null;
      if (!rendered?.width || !rendered.height) {
        reportWarning(options, "empty-node", `skipped empty node ${target.id}`, { nodeId: target.id });
        continue;
      }
      const { svg, width, height } = rendered;
      if (pdf) {
        const data = await rasterize(svg, "jpeg", quality);
        const meta = await import("sharp").then((m) => m.default(data).metadata());
        pages.push({ data, width, height, pixelWidth: meta.width, pixelHeight: meta.height });
      } else {
        const data = format === "svg" ? svg : await rasterize(svg, format, quality);
        yield { id: target.id, format, data, width, height };
      }
      produced = true;
    }
    if (!produced) throw new PenError("nothing-to-render", pdf ? "nothing to export" : "nothing to export: the selected nodes are empty");
    if (pdf) yield { id: null, format, data: imagesToPdf(pages) };
  }

  async exportNodes(ids, format, outputPath, options = {}) {
    const normalized = normalizeExportFormat(format);
    const html = HTML_FORMATS.has(normalized);
    const outputFile = options.outputFile ? path.resolve(outputPath) : null;
    if (!html && normalized !== "pdf" && outputFile && ids.length !== 1) {
      throw new Error("a single export file requires exactly one target");
    }
    const dir = html ? path.dirname(path.resolve(outputPath ?? "export.html"))
      : outputFile ? path.dirname(outputFile) : path.resolve(outputPath ?? ".");
    const written = [];
    const warnings = options.warnings ?? new Set();
    for await (const { id, format: ext, data } of this.#render(ids, normalized, { ...options, warnings })) {
      if (!outputFile && id !== null && !isSafeFileId(id)) throw new Error(`cannot use invalid node id as an export filename: ${id}`);
      const file = html ? path.resolve(outputPath ?? "export.html") : outputFile ?? path.join(dir, `${id ?? "export"}.${ext}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, data);
      written.push(file);
    }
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
    checkLibraryAlias(id);
    if (path.extname(file) !== ".pen") throw new Error("a library must be a local .pen file");
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error("library must be a regular file up to 16 MB");
    const current = this.libraries.find((lib) => lib.id === id);
    if (current && current.uri !== file) throw new Error(`library alias already in use: ${id}`);
    const entry = { ...attachLibrary(this.doc, id, fs.readFileSync(file, "utf8")), uri: file };
    this.libraries = [...this.libraries.filter((lib) => lib.id !== id), entry];
    this.cache = null;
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

