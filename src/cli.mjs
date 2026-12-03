import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { Session } from "./session.mjs";
import { createRunner } from "./execute.mjs";
import { inspect, search, MAX_DEPTH, MAX_PAGE_SIZE } from "./inspect.mjs";
import { readSkill, skillDirectory } from "./tools.mjs";
import { getStyle, listStyles } from "./styles.mjs";
import { HTML_FORMATS, IMAGE_FORMATS } from "./raster.mjs";
import { assetInventory, describeAsset, exportAssets } from "./assets.mjs";

const PKG = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const COMMANDS = {
  pages: ["<file.pen> [--limit <n>] [--offset <n>]", { limit: {}, offset: {} }],
  search: ["<file.pen> [--name <substring>] [--type <type>] [--page <id>] [--limit <n>] [--offset <n>]", { name: {}, type: {}, page: {}, limit: {}, offset: {} }],
  get: ["<file.pen> --id <id> [--depth <n>] [--limit <n>] [--instances]", { id: {}, depth: {}, limit: {}, instances: { type: "boolean" } }],
  render: ["<file.pen> [--id <id>] --out <file> [--scale <n>] [--format <type>]", { id: {}, out: {}, scale: {}, format: {} }],
  assets: ["<file.pen> [--id <id>] [--limit <n>] [--offset <n>] [--key <key>] [--out <new-dir>]", { id: {}, limit: {}, offset: {}, key: {}, out: {} }],
  edit: ["[file.pen] --script <file.js|-> --out <new-file.pen> [--library <file.pen>]", { script: {}, out: {}, library: { multiple: true } }],
  styles: ["[style-name]", {}],
  skill: ["[reference.md | --path]", { path: { type: "boolean" } }],
};

function help() {
  return `peen ${PKG.version} — work with local .pen designs offline\n\n${Object.entries(COMMANDS).map(([name, [usage]]) => `  peen ${name} ${usage}`).join("\n")}\n\nCommands return JSON, except help, version, and skill. Search is case-insensitive by name.\nEdit never overwrites an existing file. Use --script - to read JavaScript from stdin.\n`;
}

function json(value) { process.stdout.write(`${JSON.stringify(value)}\n`); }

function integer(name, value, fallback, min, max) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) throw new Error(`--${name} must be an integer from ${min} to ${max}`);
  return n;
}

function required(value, name) {
  if (!value) throw new Error(`missing ${name}`);
  return value;
}

function assertNewOutput(out) {
  if (fs.lstatSync(out, { throwIfNoEntry: false })) throw new Error(`output already exists: ${out}`);
}

export async function main(argv = process.argv.slice(2)) {
  const [command, ...args] = argv;
  if (!command || ["help", "--help", "-h"].includes(command)) { process.stdout.write(help()); return; }
  if (["version", "--version", "-V"].includes(command)) { process.stdout.write(`${PKG.version}\n`); return; }
  if (!Object.hasOwn(COMMANDS, command)) throw new Error(`unknown command: ${command}; use peen --help`);
  const [usage, schema] = COMMANDS[command];
  const options = Object.fromEntries(Object.entries(schema).map(([key, spec]) => [key, { type: "string", ...spec }]));
  const { values, positionals } = parseArgs({ args, options: { ...options, help: { type: "boolean", short: "h" } }, allowPositionals: true });
  if (values.help) { process.stdout.write(`Usage: peen ${command} ${usage}\n`); return; }
  if (positionals.length > 1) throw new Error(`usage: peen ${command} ${usage}`);
  const [file] = positionals;
  if (command === "skill") {
    if (values.path && file) throw new Error("--path cannot be combined with a reference");
    process.stdout.write(values.path ? `${skillDirectory}\n` : readSkill(file));
    return;
  }
  if (command === "styles") { json(file ? getStyle(file) : listStyles()); return; }
  if (command === "edit") {
    const out = path.resolve(required(values.out, "--out"));
    const script = required(values.script, "--script");
    if (path.extname(out) !== ".pen") throw new Error("--out must end in .pen");
    assertNewOutput(out);
    const session = Session.open({ inPath: file, outPath: out });
    for (const lib of values.library ?? []) session.importLibrary(lib);
    const input = fs.readFileSync(script === "-" ? 0 : script, "utf8");
    const result = await createRunner(session, { allowScreenshots: false })({ input });
    // Save only after the whole snippet succeeds; directory-relative assets are not copied.
    const target = await session.save({ exclusive: true });
    json({ output: target, text: result.text, names: result.names, warnings: result.warnings });
    return;
  }
  const session = Session.open({ inPath: required(file, "a .pen path") });
  if (command === "pages") {
    const offset = integer("offset", values.offset, 0, 0, 10000);
    const limit = integer("limit", values.limit, 20, 1, MAX_PAGE_SIZE);
    const { results, ...pagination } = search(session.doc, { type: "page", limit, offset });
    json({ ...pagination, pages: results.map(({ id, name, children }) => ({ id, name, children })), warnings: [...session.importWarnings].slice(0, 20) });
  } else if (command === "search") {
    json(search(session.doc, { pageId: values.page, name: values.name, type: values.type,
      limit: integer("limit", values.limit, 20, 1, MAX_PAGE_SIZE), offset: integer("offset", values.offset, 0, 0, 10000) }));
  } else if (command === "get") {
    json(inspect(session, { id: required(values.id, "--id"), instances: values.instances, depth: integer("depth", values.depth, 1, 0, MAX_DEPTH),
      limit: integer("limit", values.limit, 20, 1, MAX_PAGE_SIZE) }));
  } else if (command === "assets") {
    if (values.key && (values.limit !== undefined || values.offset !== undefined)) throw new Error("--key cannot be combined with pagination");
    const matches = assetInventory(session, values.id).filter((asset) => !values.key || asset.key === values.key);
    if (values.key && !matches.length) throw new Error(`asset not found: ${values.key}`);
    const limit = integer("limit", values.limit, values.out ? 100 : 20, 1, MAX_PAGE_SIZE);
    const offset = integer("offset", values.offset, 0, 0, 10000);
    const selected = matches.slice(offset, offset + limit);
    let exported;
    if (values.out !== undefined) {
      const out = path.resolve(required(values.out, "--out"));
      assertNewOutput(out);
      if (values.key && !selected[0]?.read) throw new Error(`asset cannot be exported: ${selected[0]?.reason}`);
      exported = exportAssets(selected, out);
    }
    json({ total: matches.length, nextOffset: offset + selected.length < matches.length ? offset + selected.length : null,
      assets: selected.map(describeAsset), exported });
  } else if (command === "render") {
    const out = path.resolve(required(values.out, "--out"));
    const format = (values.format ?? path.extname(out).slice(1)).toLowerCase();
    if (!IMAGE_FORMATS.has(format) && !HTML_FORMATS.has(format)) throw new Error(`unsupported render format: ${format || "(missing)"}`);
    if (path.extname(out).toLowerCase() === ".pen") throw new Error("render output cannot be a .pen file");
    assertNewOutput(out);
    const scale = values.scale === undefined ? 1 : Number(values.scale);
    if (!Number.isFinite(scale) || scale <= 0 || scale > 8) throw new Error("--scale must be greater than 0 and at most 8");
    const id = values.id ?? session.pages().find((page) => page.root.children.length)?.id;
    if (!id) throw new Error("nothing to render: no page has visible content");
    const warnings = new Set();
    await session.exportNodes([id], format, out, { scale, warnings, outputFile: true });
    json({ id, output: out, warnings: [...warnings] });
  }
}
