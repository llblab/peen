// Style archetypes returned by the get_style tool.
export const STYLES = {
  "Swiss Editorial": {
    description: "Grid-driven editorial layout: tight typographic hierarchy, generous whitespace, one accent color.",
    params: {},
    fonts: { display: "Inter", body: "Inter", mono: "JetBrains Mono" },
    colors: {
      background: "#FBFBF9",
      surface: "#FFFFFF",
      text: "#111111",
      muted: "#6B6B6B",
      accent: "#D7263D",
      border: "#E4E4E0",
    },
    type: { displaySize: 64, headingSize: 32, bodySize: 16, labelSize: 12, lineHeight: 1.25 },
    spacing: { unit: 8, section: 96, gap: 24 },
    notes: ["Left-align everything, never center long copy.", "Use one accent per screen.", "Rule lines instead of boxes."],
  },
  "Night Product": {
    description: "Dark product UI for dashboards and developer tools: elevated surfaces, soft glow, high contrast type.",
    params: {},
    fonts: { display: "Inter", body: "Inter", mono: "JetBrains Mono" },
    colors: {
      background: "#0B0B12",
      surface: "#15151F",
      elevated: "#1E1E2B",
      text: "#F5F5FA",
      muted: "#9A9AB0",
      accent: "#7C5CFF",
      border: "#2A2A3A",
    },
    type: { displaySize: 56, headingSize: 28, bodySize: 15, labelSize: 12, lineHeight: 1.4 },
    spacing: { unit: 8, section: 80, gap: 20 },
    notes: ["Keep surfaces one step apart, never two.", "Glow only on the primary action."],
  },
  "Warm Paper": {
    description: "Print-inspired warmth: serif display type, paper background, restrained palette for editorial and lifestyle brands.",
    params: { brand: { description: "Brand accent color, hex", type: "color", default: "#B4553A" } },
    fonts: { display: "Playfair Display", body: "Inter", mono: "IBM Plex Mono" },
    colors: {
      background: "#F6F1E8",
      surface: "#FFFDF8",
      text: "#2B2620",
      muted: "#7A6F63",
      accent: "#B4553A",
      border: "#E0D6C6",
    },
    type: { displaySize: 72, headingSize: 34, bodySize: 17, labelSize: 12, lineHeight: 1.45 },
    spacing: { unit: 8, section: 112, gap: 28 },
    notes: ["Serif for display, sans for interface.", "Photography should share the paper tone."],
  },
  "Bold Poster": {
    description: "Loud display type, oversized numerals, two-color contrast for launches and campaigns.",
    params: { accent: { description: "Accent color, hex", type: "color", default: "#F2FF3D" } },
    fonts: { display: "Inter", body: "Inter", mono: "Roboto Mono" },
    colors: {
      background: "#121212",
      surface: "#1C1C1C",
      text: "#FFFFFF",
      muted: "#B4B4B4",
      accent: "#F2FF3D",
      border: "#333333",
    },
    type: { displaySize: 120, headingSize: 48, bodySize: 18, labelSize: 14, lineHeight: 1.1 },
    spacing: { unit: 12, section: 140, gap: 32 },
    notes: ["One idea per screen.", "Set display type tight and large."],
  },
};

export function listStyles() {
  return Object.entries(STYLES).map(([name, style]) => ({
    name,
    description: style.description,
    requires: style.params && Object.keys(style.params).length ? Object.keys(style.params) : undefined,
  }));
}

export function getStyle(name, params = {}) {
  if (!Object.hasOwn(STYLES, name)) throw new Error(`unknown style "${name}"; call get_style without a name to list them`);
  const style = STYLES[name];
  const resolved = structuredClone(style);
  for (const [key, def] of Object.entries(style.params ?? {})) {
    const value = params?.[key] ?? def.default;
    if (value == null) throw new Error(`style "${name}" needs the "${key}" param`);
    if (key === "brand" || key === "accent") resolved.colors.accent = value;
    else resolved.params[key] = value;
  }
  return resolved;
}
