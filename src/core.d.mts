export type Theme = Record<string, string>;
export type VariableReference = `$${string}`;
export type PenScalar = string | number | boolean;
export interface PenVariable {
  type: "color" | "number" | "string" | "boolean";
  value: PenScalar | { value: PenScalar; theme?: Theme }[];
}
export type PenVariables = Record<string, PenVariable>;

export interface PenPaint {
  type: string;
  enabled?: boolean | VariableReference;
  color?: string;
  url?: string;
  mode?: string;
  opacity?: number | VariableReference;
  gradientType?: string;
  colors?: { color: string; position: number | VariableReference }[];
  [property: string]: unknown;
}
export interface PenEffect {
  type: string;
  enabled?: boolean | VariableReference;
  radius?: number | VariableReference;
  color?: string;
  [property: string]: unknown;
}
type Paint = string | PenPaint | (string | PenPaint)[];
type Numeric = number | VariableReference;

export interface PenNodeFields {
  type: string;
  name?: string;
  x?: Numeric;
  y?: Numeric;
  width?: number | string;
  height?: number | string;
  rotation?: Numeric;
  opacity?: Numeric;
  enabled?: boolean | VariableReference;
  layout?: "horizontal" | "vertical" | "none" | VariableReference;
  layoutPosition?: "auto" | "absolute" | VariableReference;
  alignItems?: "start" | "center" | "end" | VariableReference;
  justifyContent?: "start" | "center" | "end" | "space_between" | "space_around" | VariableReference;
  gap?: Numeric;
  padding?: Numeric | Numeric[];
  clip?: boolean | VariableReference;
  flipX?: boolean | VariableReference;
  flipY?: boolean | VariableReference;
  fill?: Paint;
  stroke?: Paint | { fill: Paint; thickness?: Numeric | Record<string, Numeric>; align?: string; [property: string]: unknown };
  strokeWidth?: Numeric | Record<string, Numeric>;
  strokeAlignment?: string;
  cornerRadius?: Numeric | Numeric[];
  effect?: PenEffect | PenEffect[];
  theme?: Theme;
  reusable?: boolean | Theme | Record<string, string[]>;
  ref?: string;
  variant?: Theme;
  descendants?: Record<string, PenNodePatch>;
  content?: string;
  fontFamily?: string;
  fontSize?: Numeric;
  fontWeight?: number | string;
  fontStyle?: string;
  lineHeight?: Numeric;
  letterSpacing?: Numeric;
  textGrowth?: "auto" | "fixed-width" | "fixed-width-height" | VariableReference;
  textAlign?: string;
  textAlignVertical?: string;
  geometry?: string;
  viewBox?: number[] | string;
  icon?: string;
  library?: string;
  iconFontName?: string;
  iconFontFamily?: string;
  scriptUri?: string;
  url?: string;
  [property: string]: unknown;
}

export interface PenNode extends PenNodeFields {
  id: string;
  children?: PenNode[];
}
export interface PenNodeInput extends PenNodeFields {
  id?: string;
  children?: PenNodeInput[];
}
export type PenNodePatch = Partial<PenNodeInput>;
export interface PenPage extends PenNode {
  type: "page";
  children: PenNode[];
}
/** Native serializable shape: root children are pages or legacy canvas layers. */
export interface PenDocumentData {
  version: string;
  children: PenNode[];
  variables?: PenVariables;
  themes?: Record<string, string[]>;
  imports?: Record<string, string>;
  [property: string]: unknown;
}
/** Editable engine representation with pages, including a synthetic page for a flat canvas. */
export interface PenDocument extends PenDocumentData {
  children: PenPage[];
}

export type DiagnosticCode =
  | "unresolved-component" | "cyclic-component" | "unresolved-variable"
  | "unsupported-node-type" | "unsupported-layout-property"
  | "empty-node" | "library-unavailable" | "image-unavailable"
  | "unsupported-icon" | "browser-placeholder" | "script-placeholder"
  | "mesh-gradient-fallback" | "angular-gradient-fallback" | "polygon-corner-fallback"
  | "unsupported-shader-fill" | "stroke-width-fallback" | "stroke-alignment-fallback"
  | "unsupported-background-blur" | "unsupported-shader-effect"
  | "text-fill-unavailable" | "html-path-fallback" | "path-bounds-fallback";
export interface PenDiagnostic {
  severity: "warning";
  code: DiagnosticCode;
  message: string;
  nodeId?: string;
  property?: string;
}
export type PenErrorCode =
  | "invalid-document" | "mixed-root" | "document-limit" | "invalid-node" | "invalid-node-id"
  | "duplicate-node-id" | "invalid-flat-canvas" | "node-not-found" | "layout-limit"
  | "invalid-library-alias" | "node-not-rendered" | "invalid-scale" | "unsupported-format" | "nothing-to-render"
  | "invalid-edit" | "invalid-override" | "unresolved-ref-target" | "unresolved-component" | "cyclic-component"
  | "unsupported-polygon" | "unsupported-gradient" | "unsupported-path" | "unsupported-mesh" | "mesh-limit";
export class PenError extends Error {
  constructor(code: PenErrorCode, message: string, context?: { cause?: unknown; nodeId?: string });
  readonly code: PenErrorCode;
  readonly nodeId?: string;
}

/** Build the SVG path geometry of a regular polygon with an optional circular fillet in layer coordinates. */
export function polygonPath(width: number, height: number, count?: number, radius?: number): string;
export function createDocument(): PenDocument;
export function parseDocument(input: unknown): PenDocument;
export function documentData(doc: PenDocument): PenDocumentData;
export function serializeDocument(doc: PenDocument): string;
export function lookup(doc: PenDocument, id: string): PenNode | null;
export type PenPathHit =
  | { node: PenDocument; parent: null; index: -1; isDocument: true; library?: never; instance?: never }
  | { node: PenNode; parent: PenNode | PenDocument | null; index: number; isDocument?: never; library?: true;
      instance?: { refNode: PenNode; relPath: string } };
export function resolvePath(doc: PenDocument, path: string): PenPathHit;
export function expandNode(doc: PenDocument, node: PenNode): PenNode;
export function resolveRefTarget(doc: PenDocument, refNode: PenNode): PenNode | null;
export function variableValue(doc: PenDocument, name: string, theme?: Theme): PenScalar | undefined;
export function resolveVariables(doc: PenDocument, node: PenNode, theme?: Theme, missing?: Set<string>): PenNode;

export function insertNode(doc: PenDocument, parent: string | undefined, data: PenNodeInput): string;
export function updateNode(doc: PenDocument, path: string, data: PenNodePatch): void;
export function replaceNode(doc: PenDocument, path: string, data: PenNodeInput): string;
export function copyNode(doc: PenDocument, path: string, parent?: string, override?: PenNodePatch): string;
export function moveNode(doc: PenDocument, path: string, parent?: string | null, index?: number): void;
export function deleteNode(doc: PenDocument, path: string): void;
export function setVariables(doc: PenDocument, variables: PenVariables, replace?: boolean): {
  variables: PenVariables; themes?: Record<string, string[]>;
};

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface LayoutTree extends Bounds {
  node: PenNode;
  children: LayoutTree[];
  text?: { lines: string[]; lineHeight: number; width: number };
  absolute?: boolean;
  index?: number;
}
export interface PositionedNode extends LayoutTree {
  children: PositionedNode[];
  parent: PositionedNode | null;
  pageId: string;
  bounds: Bounds;
  absX: number;
  absY: number;
  depth: number;
  index: number;
}
export interface LayoutPage {
  id: string;
  name: string;
  root: PositionedNode;
  width: number;
  height: number;
  problems: Map<string, "fully clipped" | "partially clipped">;
}
export interface LayoutResult {
  pages: LayoutPage[];
  warnings: Set<string>;
}
export interface DiagnosticOptions {
  onDiagnostic?: (diagnostic: PenDiagnostic) => void;
}
export interface LayoutOptions extends DiagnosticOptions {
  warnings?: Set<string>;
  pages?: readonly PenPage[];
}
export type AxisSizing = { mode: "auto" } | { mode: "fixed"; value: number } | { mode: "fill" | "fit"; fallback?: number };
export interface OccurrenceLayout {
  flow: "none" | "horizontal" | "vertical";
  absolute: boolean;
  width: AxisSizing;
  height: AxisSizing;
  padding: { top: number; right: number; bottom: number; left: number };
  gap: number;
  alignItems: "start" | "center" | "end";
  justifyContent: "start" | "center" | "end" | "space_between" | "space_around";
}
export interface PenOccurrence {
  address: string;
  authoredAddress: string;
  sourceId: string;
  instanceId?: string;
  replacement: boolean;
  authored: PenNodeFields & Pick<PenNode, "id">;
  node: PenNodeFields & Pick<PenNode, "id">;
  layout: OccurrenceLayout;
  children: PenOccurrence[];
}
export interface OccurrenceOptions extends DiagnosticOptions {
  pages?: readonly PenPage[];
  /** Own properties supplied by the host; copied without variable resolution. */
  opaqueFields?: readonly string[];
}
/** Detached occurrences, including disabled layers, in source order. */
export function resolveOccurrences(doc: PenDocument, options?: OccurrenceOptions): PenOccurrence[];
export function layoutDocument(doc: PenDocument, options?: LayoutOptions): LayoutResult;
export function layoutFor(doc: PenDocument, id: string, options?: Omit<LayoutOptions, "pages">): LayoutResult;
export function layoutTree(node: PenNode, available?: { width?: number; height?: number },
  bounds?: { width?: number; height?: number }, warnings?: Set<string>): LayoutTree;
export function layoutTree(node: null, available?: { width?: number; height?: number },
  bounds?: { width?: number; height?: number }, warnings?: Set<string>): null;
export function layoutEntries(root: PositionedNode | null | undefined, instance?: string | null): Generator<[string, PositionedNode]>;
export function layoutEntries(root: LayoutTree | null | undefined, instance?: string | null): Generator<[string, LayoutTree]>;
export function findLayoutNode(root: PositionedNode | null | undefined, id: string): PositionedNode | null;
export function findLayoutNode(root: LayoutTree | null | undefined, id: string): LayoutTree | null;

export interface LibraryContents {
  id: string;
  nodes: string[];
  variables: string[];
}
export function attachLibrary(doc: PenDocument, alias: string, input: unknown): LibraryContents;
export type ResourceReference =
  | { kind: "library"; alias: string; source: string }
  | ({ kind: "image" | "shader" | "script"; source: string } & LayerResource)
  | ({ kind: "icon"; source: string; library?: string } & LayerResource);
interface LayerResource {
  nodeId: string;
  overridePath?: string;
}
export function resourceReferences(doc: PenDocumentData): ResourceReference[];

export interface StyleSummary {
  name: string;
  description: string;
  requires?: string[];
}
export interface StylePreset {
  description: string;
  params: Record<string, { description: string; type: string; default?: string } | string>;
  fonts: Record<"display" | "body" | "mono", string>;
  colors: Record<string, string>;
  type: Record<string, number>;
  spacing: Record<string, number>;
  notes: string[];
}
export function listStyles(): StyleSummary[];
export function getStyle(name: string, params?: Record<string, string>): StylePreset;
