// HTML export: absolute-positioned DOM mirroring the laid-out page.
import { parseColor, toCssColor } from "./color.mjs";
import { resolveFillImage } from "./media.mjs";
import { reportWarning } from "./diagnostics.mjs";
import { familyScale, normalizeWeight } from "./metrics.mjs";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const px = (n) => `${Math.round(Number(n) * 100) / 100}px`;

function firstColor(fill) {
  const list = Array.isArray(fill) ? fill : [fill];
  for (const entry of list) {
    if (entry == null) continue;
    if (typeof entry === "object" && entry.type === "color") {
      const c = parseColor(entry.color);
      if (c) return c;
    } else if (typeof entry === "object" && entry.type === "gradient") {
      const c = parseColor(entry.colors?.[0]?.color);
      if (c) return c;
    } else {
      const c = parseColor(entry);
      if (c) return c;
    }
  }
  return null;
}

function imageFill(node) {
  const list = Array.isArray(node.fill) ? node.fill : [node.fill];
  return list.find((entry) => entry && typeof entry === "object" && entry.type === "image") ?? null;
}

function radiusOf(node) {
  if (node.cornerRadius == null) return null;
  if (Array.isArray(node.cornerRadius)) return node.cornerRadius.map((v) => px(Number(v) || 0)).join(" ");
  return px(Number(node.cornerRadius) || 0);
}

export function renderHtmlPage(targets, options = {}) {
  const warnings = options.warnings ?? new Set();
  const mode = options.mode ?? "css";
  const blocks = [];
  for (const target of targets) {
    if (!target.node) {
      blocks.push(
        `<div class="${mode === "tailwind" ? "relative" : ""}" style="position:relative;width:${px(target.page.width)};height:${px(target.page.height)}">` +
        (target.page.root.children ?? []).map((child) => emit(child, mode, options, warnings)).join("") +
        "</div>",
      );
    } else {
      blocks.push(emit({ ...target.node, x: 0, y: 0 }, mode, options, warnings));
    }
  }
  const body = blocks.join("\n");
  if (!options.scaffold) return body;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>peen export</title>
<style>html,body{margin:0;padding:0}*{box-sizing:border-box}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

function emit(ln, mode, options, warnings) {
  const node = ln.node;
  const styles = {
    position: "absolute",
    left: px(ln.x),
    top: px(ln.y),
    width: px(ln.width),
    height: px(ln.height),
  };
  const cls = [];
  const attrId = options.includeLayerIds ? ` data-id="${esc(node.id)}"` : "";
  const attrName = options.includeLayerNames && node.name ? ` data-name="${esc(node.name)}"` : "";
  const extra = `${attrId}${attrName}`;

  if (node.type === "text") {
    const color = firstColor(node.fill);
    if (!color) reportWarning({ warnings, onDiagnostic: options.onDiagnostic },
      "text-fill-unavailable", `text ${node.id} has no supported fill and is invisible`, { nodeId: node.id });
    Object.assign(styles, {
      color: color ? toCssColor(color) : "transparent",
      fontFamily: `${JSON.stringify(String(node.fontFamily ?? "Inter"))}, ${familyScale(node.fontFamily) === 0.94 ? "Georgia, serif" : "Helvetica, Arial, sans-serif"}`,
      fontSize: px(Number(node.fontSize) || 16),
      fontWeight: String(normalizeWeight(node.fontWeight)),
      lineHeight: px(ln.text?.lineHeight ?? (Number(node.fontSize) || 16) * 1.21),
      textAlign: ["left", "right", "center", "justify"].includes(node.textAlign) ? node.textAlign : "left",
      whiteSpace: "pre",
      display: "flex",
      flexDirection: "column",
      justifyContent: node.textAlignVertical === "middle" ? "center" : node.textAlignVertical === "bottom" ? "flex-end" : "flex-start",
    });
    if (node.letterSpacing) styles.letterSpacing = px(Number(node.letterSpacing) || 0);
    if (node.fontStyle === "italic") styles.fontStyle = "italic";
    const text = (ln.text?.lines ?? [String(node.content ?? "")]).join("\n");
    return `<div${extra}${classAttr(styles, cls, mode)}>${esc(text)}</div>`;
  }

  const effects = Array.isArray(node.effect) ? node.effect : [node.effect];
  const blur = effects.find((effect) => effect?.type === "background_blur" && effect.enabled !== false);
  const blurRadius = Number(blur?.radius);
  if (Number.isFinite(blurRadius) && blurRadius > 0) styles.backdropFilter = `blur(${px(blurRadius)})`;
  const image = imageFill(node);
  const color = firstColor(node.fill);
  if (color) styles.background = toCssColor(color);
  const radius = radiusOf(node);
  if (radius) styles.borderRadius = radius;
  if (image) {
    const href = resolveFillImage(image.url, options.resolveAsset, node.id, warnings, options.onDiagnostic);
    styles.backgroundImage = href ? `url("${href}")` : "none";
    styles.backgroundSize = image.mode === "stretch" ? "100% 100%" : image.mode === "contain" ? "contain" : "cover";
    styles.backgroundPosition = "center";
    styles.backgroundRepeat = "no-repeat";
  }
  if (node.stroke) {
    const strokeColor = firstColor(node.stroke);
    const width = typeof node.strokeWidth === "object"
      ? Math.max(...["top", "right", "bottom", "left"].map((s) => Number(node.strokeWidth?.[s]) || 0))
      : Number(node.strokeWidth) || 0;
    if (strokeColor && width > 0) styles.border = `${px(width)} solid ${toCssColor(strokeColor)}`;
  }
  if (node.type === "ellipse") styles.borderRadius = "50%";
  if (node.clip) styles.overflow = "hidden";
  if (node.opacity != null && Number(node.opacity) !== 1) styles.opacity = String(Number(node.opacity));
  if (Number(node.rotation)) styles.transform = `rotate(${-Number(node.rotation)}deg)`;
  if (node.type === "note") {
    const c = parseColor(node.color) ?? { r: 254, g: 228, b: 132, a: 1 };
    styles.background = toCssColor(c);
    return `<div${extra}${classAttr(styles, cls, mode)}><div style="padding:8px 12px;font:14px/20px Inter,sans-serif;color:#3a3a44;white-space:pre">${esc(node.content ?? "")}</div></div>`;
  }
  if (node.type === "path" && node.geometry) {
    reportWarning({ warnings, onDiagnostic: options.onDiagnostic },
      "html-path-fallback", `path node ${node.id} exports as a box in HTML (SVG geometry is not converted)`, { nodeId: node.id });
  }
  const children = (ln.children ?? []).map((child) => emit(child, mode, options, warnings)).join("");
  return `<div${extra}${classAttr(styles, cls, mode)}>${children}</div>`;
}

function classAttr(styles, cls, mode) {
  if (mode === "tailwind") {
    const tw = [];
    for (const [prop, value] of Object.entries(styles)) {
      const map = {
        position: () => (value === "absolute" ? "absolute" : null),
        left: () => `left-[${value}]`,
        top: () => `top-[${value}]`,
        width: () => `w-[${value}]`,
        height: () => `h-[${value}]`,
        color: () => `text-[${value}]`,
        background: () => `bg-[${value}]`,
        borderRadius: () => `rounded-[${value}]`,
        overflow: () => (value === "hidden" ? "overflow-hidden" : null),
        opacity: () => `opacity-[${value}]`,
        fontFamily: () => null,
        fontSize: () => `text-[${value}]`,
        fontWeight: () => `font-[${value}]`,
        lineHeight: () => `leading-[${value}]`,
        letterSpacing: () => `tracking-[${value}]`,
        textAlign: () => (value === "left" ? "text-left" : value === "center" ? "text-center" : value === "right" ? "text-right" : null),
        border: () => null,
        display: () => (value === "flex" ? "flex" : null),
        flexDirection: () => (value === "column" ? "flex-col" : null),
        justifyContent: () => (value === "center" ? "justify-center" : value === "flex-end" ? "justify-end" : null),
        whiteSpace: () => null,
      };
      const value2 = map[prop]?.();
      if (value2) tw.push(value2);
    }
    const leftover = Object.entries(styles)
      .filter(([prop]) => !["position", "left", "top", "width", "height", "color", "background", "borderRadius", "overflow", "opacity", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "textAlign", "display", "flexDirection", "justifyContent"].includes(prop))
      .map(([prop, value]) => `${camelToKebab(prop)}:${value}`);
    const styleAttr = leftover.length ? ` style="${esc(leftover.join(";"))}"` : "";
    return ` class="${tw.join(" ")}${cls.length ? ` ${cls.join(" ")}` : ""}"${styleAttr}`;
  }
  const style = Object.entries(styles).map(([prop, value]) => `${camelToKebab(prop)}:${value}`).join(";");
  return ` style="${esc(style)}"`;
}

function camelToKebab(prop) {
  return prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}
