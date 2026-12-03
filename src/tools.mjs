// Access the references bundled with the Peen skill.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const skillDirectory = fileURLToPath(new URL("../skills/peen-bootstrap", import.meta.url));

export function readSkill(reference = "SKILL.md") {
  // Keep the original CLI reference names as views into the standalone skill.
  const heading = reference === "execute.md" ? "The execute API"
    : ["schema.md", "pen-schema.md"].includes(reference) ? ".pen node reference" : null;
  if (heading) {
    const section = readSkill().split(/^## /m).slice(1).find((body) => body.startsWith(heading + "\n"));
    if (!section) throw new Error(`skill section not found: ${heading}`);
    return "# " + section.trimEnd().replace(/^#(##+) /gm, "$1 ") + "\n";
  }
  if (!/^(?:[\w-]+\/)*[\w-]+\.md$/.test(reference)) throw new Error(`invalid skill path: ${reference}`);
  const file = path.join(skillDirectory, reference);
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`skill file not found: ${reference}`);
  return fs.readFileSync(file, "utf8");
}
