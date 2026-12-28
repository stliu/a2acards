// Packs the JSON, Markdown and badge files of the listings into a fixed number of files.
// worker/listing-files.js explains the format and serves the packed files.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PACK_COUNT, packNumber, packPath } from "../worker/listing-files.js";

// Workers static assets refuse a file over 25 MiB. A pack is read whole for one listing file,
// so it should stay far smaller than that.
export const PACK_MAX_BYTES = 4 * 1024 * 1024;

/** The bytes of one pack. `files` is [{ slug, json, md, svg }] with text values. */
export function buildPack(files) {
  const header = {};
  const parts = [];
  let offset = 0;
  for (const { slug, ...kinds } of files) {
    header[slug] = {};
    for (const [kind, text] of Object.entries(kinds)) {
      const bytes = Buffer.from(text, "utf8");
      const hash = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 20);
      header[slug][kind] = [offset, bytes.length, hash];
      parts.push(bytes);
      offset += bytes.length;
    }
  }
  return Buffer.concat([Buffer.from(`${JSON.stringify(header)}\n`, "utf8"), ...parts]);
}

/** Writes every pack under `distDir`. Returns the number of listings and the largest pack size. */
export function writePacks(distDir, files) {
  const packs = Array.from({ length: PACK_COUNT }, () => []);
  for (const file of files) packs[packNumber(file.slug)].push(file);
  fs.mkdirSync(path.dirname(path.join(distDir, packPath(0))), { recursive: true });
  let largest = 0;
  packs.forEach((pack, number) => {
    const bytes = buildPack(pack);
    if (bytes.length > PACK_MAX_BYTES) {
      throw new Error(`Listing pack ${number} has ${bytes.length} bytes, over ${PACK_MAX_BYTES}. Raise PACK_COUNT.`);
    }
    largest = Math.max(largest, bytes.length);
    fs.writeFileSync(path.join(distDir, packPath(number)), bytes);
  });
  return { listings: files.length, largest };
}
