/**
 * Image processing on the server (sharp): project logos and thumbnails of decision images.
 * The type is decided by the file's first bytes, never by its name or the browser's claim; only PNG, JPEG and WebP
 * are accepted (no SVG, no HTML, no GIF animation tricks). Everything is re-encoded, so nothing of the original file
 * (metadata, trailing data) survives.
 */
import { tameColor } from "./projcolor.ts";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { KokpitError } from "./errors.ts";
import { t } from "./i18n.ts";

export type RasterType = "image/png" | "image/jpeg" | "image/webp";

/** Real type from the magic bytes, or null. */
export function sniff(buf: Uint8Array): RasterType | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 12 && String.fromCharCode(...buf.slice(0, 4)) === "RIFF" && String.fromCharCode(...buf.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/** GIF header (only accepted for Martin's message images; the first frame is taken). */
export function isGif(buf: Uint8Array): boolean {
  return buf.length >= 6 && String.fromCharCode(...buf.slice(0, 6)).startsWith("GIF8") && (buf[4] === 0x37 || buf[4] === 0x39) && buf[5] === 0x61;
}

export const LOGO_MAX_INPUT = 4 * 1024 * 1024 - 64 * 1024;
export const LOGO_MAX_OUTPUT = 64 * 1024;

export type Logo = { data: Buffer; type: "image/webp" | "image/png"; hash: string };

/** Upload → square logo (centre crop), at most 256 px, WebP (PNG when WebP would not be smaller), ≤ 64 kB. */
/** The main colour of a processed logo as a project colour (`tameColor`); null when it cannot be read. */
export async function logoColor(data: Uint8Array): Promise<string | null> {
  try {
    const { dominant } = await sharp(data).flatten({ background: "#ffffff" }).stats();
    return tameColor(dominant.r, dominant.g, dominant.b);
  } catch { return null; }
}

export async function processLogo(input: Uint8Array): Promise<Logo> {
  if (input.length === 0) throw new KokpitError(400, "logo_empty", t("Soubor je prázdný."));
  if (input.length > LOGO_MAX_INPUT) throw new KokpitError(413, "logo_too_large", t("Logo může mít nejvýš 3,9 MB."));
  if (!sniff(input)) throw new KokpitError(400, "logo_type", t("Logo jen jako PNG, JPEG nebo WebP (SVG ne)."));
  try {
    const meta = await sharp(input, { limitInputPixels: 40_000_000, animated: false, failOn: "error" }).metadata();
    if (!meta.width || !meta.height || !["png", "jpeg", "webp"].includes(meta.format ?? "")) throw new Error("format");
  } catch {
    throw new KokpitError(400, "logo_type", t("Soubor se nedá přečíst jako obrázek PNG, JPEG nebo WebP."));
  }
  for (const size of [256, 192, 128, 96]) {
    const base = sharp(input, { limitInputPixels: 40_000_000, animated: false }).rotate().resize(size, size, { fit: "cover", position: "centre" });
    for (const quality of [86, 76, 64]) {
      const webp = await base.clone().webp({ quality, alphaQuality: 90, effort: 5 }).toBuffer();
      if (webp.length <= LOGO_MAX_OUTPUT) {
        const png = size <= 128 ? await base.clone().png({ compressionLevel: 9, palette: true }).toBuffer() : null;
        const pick = png && png.length < webp.length ? { data: png, type: "image/png" as const } : { data: webp, type: "image/webp" as const };
        return { ...pick, hash: createHash("sha256").update(pick.data).digest("hex").slice(0, 16) };
      }
    }
  }
  throw new KokpitError(413, "logo_too_large", t("Logo se nepodařilo zmenšit pod 64 kB."));
}

/** Thumbnail of a decision image (data URI from the item body) as WebP, `size` px square, contain on white. */
export async function thumbnail(dataUri: string, size: number): Promise<Buffer> {
  const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUri);
  if (!m) throw new KokpitError(404, "not_found", t("Obrázek tu není."));
  const buf = Buffer.from(m[2], "base64");
  return sharp(buf, { limitInputPixels: 20_000_000, animated: false })
    .resize(size, size, { fit: "contain", background: "#ffffff" })
    .flatten({ background: "#ffffff" })
    .webp({ quality: 78 })
    .toBuffer();
}

/** Vercel refuses request bodies over 4.5 MB before the function runs. */
export const ASSET_MAX_INPUT = 4_400_000;
export const ASSET_MAX_OUTPUT = 400 * 1024;
export const ASSET_MAX_SIDE = 1600;

export type Asset = { data: Buffer; thumb: Buffer; width: number; height: number; hash: string };

/**
 * Image for an item (mockups, screenshots): type by file header (PNG, JPEG, WebP; no SVG), longer side ≤ 1600 px,
 * re-encoded to WebP ≤ 400 kB (quality, then size step down), plus a 480 px thumbnail ≤ 64 kB.
 */
/**
 * Card thumbnail: 480 px wide (a tall phone screenshot keeps its width; cards show its top), at most 1 920 px tall,
 * ≤ 64 kB. Also used by scripts/rebuild-thumbs.ts for assets uploaded before this rule.
 */
export async function assetThumb(data: Uint8Array): Promise<Buffer> {
  for (const [w, q] of [[480, 72], [480, 60], [360, 60], [320, 55]] as const) {
    const out = await sharp(data).resize(w, w * 4, { fit: "inside", withoutEnlargement: true }).webp({ quality: q }).toBuffer();
    if (out.length <= 64 * 1024) return out;
  }
  return sharp(data).resize(320, 320, { fit: "inside" }).webp({ quality: 50 }).toBuffer();
}

export async function processAsset(input: Uint8Array, opt: { gif?: boolean } = {}): Promise<Asset> {
  if (input.length === 0) throw new KokpitError(400, "asset_empty", t("Soubor je prázdný."));
  if (input.length > ASSET_MAX_INPUT) throw new KokpitError(413, "asset_too_large", t("Obrázek může mít nejvýš 4 MB."));
  const gif = !!opt.gif && isGif(input);
  if (!sniff(input) && !gif) throw new KokpitError(400, "asset_type", opt.gif ? t("Obrázek jen jako PNG, JPEG, WebP nebo GIF (SVG ne).") : t("Obrázek jen jako PNG, JPEG nebo WebP (SVG ne)."));
  try {
    const meta = await sharp(input, { limitInputPixels: 50_000_000, animated: false, failOn: "error" }).metadata();
    if (!meta.width || !meta.height || !["png", "jpeg", "webp", ...(gif ? ["gif"] : [])].includes(meta.format ?? "")) throw new Error("format");
  } catch {
    throw new KokpitError(400, "asset_type", t("Soubor se nedá přečíst jako obrázek."));
  }
  for (const side of [ASSET_MAX_SIDE, 1280, 1024, 800]) {
    const base = sharp(input, { limitInputPixels: 50_000_000, animated: false }).rotate()
      .resize(side, side, { fit: "inside", withoutEnlargement: true });
    for (const quality of [82, 72, 62]) {
      const { data, info } = await base.clone().webp({ quality, effort: 4 }).toBuffer({ resolveWithObject: true });
      if (data.length <= ASSET_MAX_OUTPUT) {
        const thumb = await assetThumb(data);
        return { data, thumb, width: info.width, height: info.height, hash: createHash("sha256").update(data).digest("hex").slice(0, 16) };
      }
    }
  }
  throw new KokpitError(413, "asset_too_large", t("Obrázek se nepodařilo zmenšit pod 400 kB."));
}
