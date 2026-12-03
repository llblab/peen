// Rasterization (PNG/JPEG/WEBP via sharp) and a tiny PDF writer for image pages.
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const IMAGE_FORMATS = new Set(["png", "jpeg", "jpg", "webp", "pdf", "svg"]);
export const HTML_FORMATS = new Set(["html", "html-css", "html-tailwind"]);

function normalizeFormat(format) {
  const value = String(format ?? "png").toLowerCase();
  if (value === "jpg") return "jpeg";
  return value;
}

// Fontconfig chooses its config on first use. Leave configured hosts alone;
// only a raster request on bare Linux should select our package-relative face.
function configureRasterFonts() {
  const env = process.env;
  if (process.platform !== "linux" || ["FONTCONFIG_FILE", "FONTCONFIG_PATH", "FONTCONFIG_SYSROOT"].some(key => key in env)) return;
  if (existsSync("/etc/fonts/fonts.conf") || existsSync("/usr/local/etc/fonts/fonts.conf")) return;
  const home = homedir();
  const user = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "fontconfig");
  if (existsSync(path.join(user, "fonts.conf")) || existsSync(path.join(home, ".fonts.conf"))) return;
  if (["/etc/fonts/conf.d", path.join(user, "conf.d"), path.join(home, ".fonts.conf.d")].some(dir => {
    try { return readdirSync(dir).some(name => name.endsWith(".conf")); }
    catch (error) { return error.code !== "ENOENT" && error.code !== "ENOTDIR"; }
  })) return;
  env.FONTCONFIG_FILE = fileURLToPath(new URL("./fonts/fonts.conf", import.meta.url));
}

let sharpModule;
export async function rasterize(svg, format, quality = 90) {
  const fmt = normalizeFormat(format);
  if (!sharpModule) {
    configureRasterFonts();
    sharpModule = import("sharp");
  }
  const { default: sharp } = await sharpModule;
  const input = sharp(Buffer.from(svg), { density: 72 });
  if (fmt === "png") return input.png().toBuffer();
  if (fmt === "jpeg") return input.jpeg({ quality }).toBuffer();
  if (fmt === "webp") return input.webp({ quality }).toBuffer();
  throw new Error(`unsupported raster format: ${format}`);
}

/** Build a PDF from raster pages ({ data, width, height } in pixels). */
export function imagesToPdf(pages) {
  if (!pages.length) throw new Error("cannot build a PDF without pages");
  const objects = [];
  const pageObjectNumbers = [];
  const firstPageObject = 3;
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = null; // filled below
  let next = firstPageObject;
  for (const page of pages) {
    const pageNum = next++;
    const imageNum = next++;
    const contentNum = next++;
    pageObjectNumbers.push(pageNum);
    const w = page.width;
    const h = page.height;
    objects[pageNum] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${imageNum} 0 R >> >> /Contents ${contentNum} 0 R >>`;
    objects[imageNum] = {
      dict: `<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth} /Height ${page.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.data.length} >>`,
      data: page.data,
    };
    const content = `q\n${w} 0 0 ${h} 0 0 cm\n/Im0 Do\nQ\n`;
    objects[contentNum] = {
      dict: `<< /Length ${Buffer.byteLength(content)} >>`,
      data: Buffer.from(content, "latin1"),
    };
  }
  objects[2] = `<< /Type /Pages /Kids [${pageObjectNumbers.map((n) => `${n} 0 R`).join(" ")}] /Count ${pages.length} >>`;

  const chunks = [];
  let offset = 0;
  const push = (buf) => {
    chunks.push(buf);
    offset += buf.length;
  };
  const offsets = [];
  push(Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1"));
  for (let num = 1; num < objects.length; num++) {
    const obj = objects[num];
    if (obj === undefined || obj === null) continue;
    offsets[num] = offset;
    if (typeof obj === "string") {
      push(Buffer.from(`${num} 0 obj\n${obj}\nendobj\n`, "latin1"));
    } else {
      push(Buffer.from(`${num} 0 obj\n${obj.dict}\nstream\n`, "latin1"));
      push(obj.data);
      push(Buffer.from("\nendstream\nendobj\n", "latin1"));
    }
  }
  const xrefOffset = offset;
  const maxNum = objects.length;
  let xref = `xref\n0 ${maxNum}\n0000000000 65535 f \n`;
  for (let num = 1; num < maxNum; num++) {
    if (offsets[num] == null) xref += "0000000000 65535 f \n";
    else xref += `${String(offsets[num]).padStart(10, "0")} 00000 n \n`;
  }
  push(Buffer.from(xref, "latin1"));
  push(Buffer.from(`trailer\n<< /Size ${maxNum} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`, "latin1"));
  return Buffer.concat(chunks);
}

export function normalizeExportFormat(format) {
  return normalizeFormat(format);
}
