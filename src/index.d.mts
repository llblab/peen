export * from "./core.mjs";
import type {
  DiagnosticOptions, LayoutPage, LayoutResult, LayoutTree, LibraryContents, PenDocument, PenNodeFields, PenPaint, PositionedNode,
} from "./core.mjs";

export interface FileSessionOptions {
  inPath?: string;
  outPath?: string;
  activePageId?: string;
  selection?: string[];
}
export interface LibraryEntry extends LibraryContents {
  uri: string | null;
}
export interface SessionOptions extends FileSessionOptions {
  doc?: PenDocument;
  libraries?: LibraryEntry[];
}
export interface MemorySessionOptions {
  activePageId?: string;
  selection?: string[];
  libraries?: Readonly<Record<string, string | object>>;
  readAsset?: (address: string) => Uint8Array | null | undefined;
}
export interface RenderTarget {
  id: string;
  page: LayoutPage;
  node: PositionedNode | null;
  warnings: Set<string>;
}
export interface SvgOptions extends DiagnosticOptions {
  scale?: number;
  warnings?: Set<string>;
}
export interface ExportOptions extends SvgOptions {
  quality?: number;
  includeLayerNames?: boolean;
  includeLayerIds?: boolean;
  includeHtmlScaffold?: boolean;
}
export type HtmlFormat = "html" | "html-css" | "html-tailwind";
export type ImageFormat = "png" | "jpeg" | "webp";
export type RenderFormat = HtmlFormat | ImageFormat | "jpg" | "svg" | "pdf";
export type RenderArtifact =
  | { id: string; format: "svg"; data: string; width: number; height: number }
  | { id: string; format: ImageFormat; data: Uint8Array; width: number; height: number }
  | { id: null; format: HtmlFormat; data: string }
  | { id: null; format: "pdf"; data: Uint8Array };
export interface RenderResult {
  outputs: RenderArtifact[];
  warnings: Set<string>;
}
export interface SessionAppState {
  documents: {
    uri: string | null;
    name: string;
    format: "pen";
    editable: true;
    pages: { id: string; name: string; isActive: boolean }[];
    variables: string[];
    libraries: { id: string; uri: string | null }[];
  }[];
  capabilities: { Export: string[]; Execute: string; TakeScreenshot: string; Generate: string; Comments: string; Browser: string };
  warnings: string[];
}
export class Session {
  constructor(options?: SessionOptions);
  static open(options?: FileSessionOptions): Session;
  static from(input?: unknown, options?: MemorySessionOptions): Session;
  doc: PenDocument;
  inPath: string | null;
  outPath: string | null;
  selection: string[];
  activePageId: string | null;
  dirty: boolean;
  libraries: LibraryEntry[];
  importWarnings: Set<string>;
  get docPath(): string;
  get docDir(): string;
  invalidate(): void;
  layout(): LayoutResult;
  pages(): LayoutPage[];
  page(id: string | null): LayoutPage | null;
  activePage(): LayoutPage | null;
  layoutFor(id: string, options?: DiagnosticOptions): LayoutResult;
  targets(ids: readonly string[], options?: DiagnosticOptions): RenderTarget[];
  isEmpty(target: RenderTarget): boolean;
  resolveAsset(address: string, onProblem?: (reason: string) => void): string | null;
  svgFor(target: RenderTarget, options?: SvgOptions): { svg: string; width: number; height: number };
  screenshot(ids: readonly string[], options?: Omit<SvgOptions, "onDiagnostic">): Promise<{
    id: string; png: Uint8Array; width: number; height: number;
  }[]>;
  renderNodes(ids: readonly string[], format?: RenderFormat, options?: ExportOptions): Promise<RenderResult>;
  exportNodes(ids: readonly string[], format?: RenderFormat, outputPath?: string,
    options?: ExportOptions & { outputFile?: boolean }): Promise<string[]>;
  save(options?: { exclusive?: boolean }): Promise<string>;
  appState(): SessionAppState;
  loadLibrary(id: string, file: string): LibraryEntry;
  importLibrary(spec: string): LibraryEntry;
  removeLibrary(id: string): LibraryEntry;
  listLibraries(): { id: string; uri: string | null; components: string[] }[];
}

export interface AssetDescription {
  key: string;
  kind: "icon" | "image";
  source: string;
  mime?: string;
  size?: number;
  status: "available" | "missing" | "unsupported";
  reason?: string;
  renderable: boolean;
  renderReason?: string;
  usedBy: string[];
  uses: number;
}
export interface AssetRecord extends AssetDescription {
  name: string;
  ext?: string;
  read?: () => Uint8Array;
}
export function assetInventory(session: Session, id?: string): AssetRecord[];
export function describeAsset(record: AssetRecord): AssetDescription;

export function renderPageSvg(page: { root: Pick<LayoutTree, "children">; width: number; height: number },
  options?: SvgOptions & { resolveAsset?: (url: string, onProblem: (reason: string) => void) => string | null | undefined }):
  { svg: string; width: number; height: number; warnings: Set<string> };
/** Render a resolved linear or radial PEN gradient as a normalized SVG image. */
export function renderGradientPaint(paint: PenPaint): string | null;
export function pathViewBox(geometry: string, viewBox?: readonly number[]): [number, number, number, number];
export interface IconGlyph { library: "lucide"; name: string; body: string; width: number; height: number }
/** Look up the package-owned glyph and its geometry without applying a layer's ink or transform. */
export function resolveIcon(node: Pick<PenNodeFields, "icon" | "library" | "iconFontName" | "iconFontFamily">): IconGlyph | null;
export function iconLicense(): string;
export interface MeshWorkBudget { pixels: number; triangles: number; samples: number }
export interface MeshPaint extends Omit<PenPaint, "type" | "colors" | "enabled" | "opacity"> {
  type: "mesh_gradient";
  columns?: number;
  rows?: number;
  colors: string[];
  points?: ([number, number] | {
    position: [number, number];
    leftHandle?: [number, number];
    rightHandle?: [number, number];
    topHandle?: [number, number];
    bottomHandle?: [number, number];
  })[];
  enabled?: boolean;
  opacity?: number;
}
export function meshWorkBudget(): MeshWorkBudget;
/** Render a resolved mesh paint as a normalized PNG, without a layer shape or a render target. */
export function renderMeshPaint(paint: MeshPaint | { type: "mesh_gradient"; enabled: false }, options?: { budget?: MeshWorkBudget }): { bytes: Uint8Array; width: number; height: number } | null;
export function readSkill(reference?: string): string;
export function main(argv?: string[]): Promise<void>;

export interface RunnerOptions {
  allowFiles?: boolean;
  allowScreenshots?: boolean;
  timeout?: number;
}
export type RunnerInput = { input: string } | { editId: string; edits: { find: string; replace: string }[] };
export interface RunnerResult {
  text: string;
  images: { id: string; data: Uint8Array; mimeType: "image/png" }[];
  warnings: string[];
  names: { name: string; id: string }[];
}
export function createRunner(session: Session, options?: RunnerOptions): (args: RunnerInput) => Promise<RunnerResult>;
