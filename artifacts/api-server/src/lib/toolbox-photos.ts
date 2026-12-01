import fs from "node:fs/promises";
import path from "node:path";
import { eq, isNull } from "drizzle-orm";
import { db, hseToolboxPhotosTable, hseToolboxPhotoFilesTable } from "@workspace/db";
import { ARTIFACT_ROOT } from "./paths";

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_TOOLBOX_PHOTOS = 3;

/** Raster formats browsers can preview; never serve SVG/HTML as evidence. */
export function photoMime(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.length >= 33 && bytes.toString("ascii", 12, 16) === "IHDR") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes.lastIndexOf(Buffer.from([0xff, 0xd9])) >= 3) return "image/jpeg";
  if (/^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6)) && bytes[bytes.length - 1] === 0x3b) return "image/gif";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) + 8 === bytes.length) return "image/webp";
  return null;
}

/** Read known historical paths without moving, deleting or overwriting files. */
export async function legacyPhoto(fileName: string): Promise<Buffer | null> {
  if (path.basename(fileName) !== fileName || /[\\/\0]/.test(fileName)) return null;
  const roots = new Set([
    path.join(ARTIFACT_ROOT, "uploads-toolbox"),
    path.join(ARTIFACT_ROOT, "artifacts/api-server/uploads-toolbox"),
    path.resolve(ARTIFACT_ROOT, "../../uploads-toolbox"),
    path.resolve(process.cwd(), "uploads-toolbox"),
    path.resolve(process.cwd(), "artifacts/api-server/uploads-toolbox"),
  ]);
  for (const root of roots) {
    try {
      const target = path.join(root, fileName);
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.size > MAX_PHOTO_BYTES) continue;
      const bytes = await fs.readFile(target);
      if (photoMime(bytes)) return bytes;
    } catch (error) {
      if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code || "")) throw error;
    }
  }
  return null;
}

/** Idempotent copy: metadata, IDs and source files are preserved, stored bytes win. */
export async function recoverToolboxPhotos() {
  const rows = await db.select({ id: hseToolboxPhotosTable.id, fileName: hseToolboxPhotosTable.fileName })
    .from(hseToolboxPhotosTable)
    .leftJoin(hseToolboxPhotoFilesTable, eq(hseToolboxPhotoFilesTable.photoId, hseToolboxPhotosTable.id))
    .where(isNull(hseToolboxPhotoFilesTable.photoId));
  let recovered = 0;
  for (const row of rows) {
    const bytes = await legacyPhoto(row.fileName);
    if (!bytes) continue;
    const inserted = await db.insert(hseToolboxPhotoFilesTable).values({ photoId: row.id, content: bytes })
      .onConflictDoNothing().returning({ id: hseToolboxPhotoFilesTable.photoId });
    recovered += inserted.length;
  }
  return { checked: rows.length, recovered, missing: rows.length - recovered };
}
