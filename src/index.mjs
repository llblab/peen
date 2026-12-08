// Public entry point for programmatic use.
export { Session } from "./session.mjs";
export * from "./core.mjs";
export { assetInventory, describeAsset } from "./assets.mjs";
export { renderPageSvg } from "./svg.mjs";
export { pathViewBox } from "./path-geometry.mjs";
export { renderGradientPaint } from "./gradient.mjs";
export { resolveIcon, iconLicense } from "./icons.mjs";
export { meshWorkBudget, renderMeshPaint } from "./mesh.mjs";
export { readSkill } from "./tools.mjs";
export { createRunner } from "./execute.mjs";
// Legacy programmatic entrypoint; importing Peen does not load the CLI.
export async function main(argv) {
  return (await import("./cli.mjs")).main(argv);
}
