import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import jpeg from "jpeg-js";
import { z } from "zod/v4";
import { ARTIFACT_ROOT } from "./paths";
import { TemplateUnavailable } from "./release-letter-pdf";
import type { ReleaseLetterDocument } from "./release-letter-document";

export const signatureDirectory = path.resolve(ARTIFACT_ROOT, "../../server/private/release-letter-signatures");
export const signatureIdentities = [
  { code: "dwayne-marshall-labangka", name: "Dwayne Marshall Labangka", position: "Chief Project Officer", filename: "02 Dwayne_LSB.jpg" },
  { code: "muhammad-faiq-aim-bin-jusnih", name: "Muhammad Fa'iq Aim Bin Jusnih", position: "Assistant Operation Manager", filename: "03 Faiq_LSB.jpg" },
] as const;
export const signatureAuthorizationSchema = z.object({
  reference: z.string().trim().min(3).max(500),
  confirmed: z.literal(true),
}).strict();
export type SignatureAuthorization = z.infer<typeof signatureAuthorizationSchema>;
export type ReleaseSignature = { bytes: Buffer; width: number; height: number; sha256: string; filename: string };
export async function loadReleaseSignature(document: Pick<ReleaseLetterDocument, "approverName" | "approverPosition">, directory = signatureDirectory): Promise<ReleaseSignature> {
  const identity = signatureIdentities.find(s => s.name === document.approverName && s.position === document.approverPosition);
  if (!identity) throw new TemplateUnavailable("Signature configuration error: the selected signatory name and designation do not match an authorized signature mapping.");
  try {
    const bytes = await fs.readFile(path.join(directory, identity.filename));
    if (bytes.length > 10 * 1024 * 1024) throw new Error("Image too large");
    const decoded = jpeg.decode(bytes, { tolerantDecoding: false, maxResolutionInMP: 10, maxMemoryUsageInMB: 64 });
    if (!decoded.width || !decoded.height) throw new Error("Invalid JPEG");
    return { bytes, width: decoded.width, height: decoded.height, sha256: createHash("sha256").update(bytes).digest("hex"), filename: identity.filename };
  } catch { throw new TemplateUnavailable(`Signature configuration error: ${identity.filename} is missing or unreadable in the private Release Letter signature directory. Contact an administrator. No signature was applied; existing records and PDFs are unchanged.`); }
}
// Configured signatories without a stored image may be approved unsigned.
// A known image mapping that is missing/corrupt or has a changed designation
// still fails closed; it must never silently become an unsigned signature.
export async function loadOptionalReleaseSignature(document: Pick<ReleaseLetterDocument, "approverName" | "approverPosition">, approverCode?: string): Promise<ReleaseSignature | undefined> {
  if (!signatureIdentities.some(identity => identity.name === document.approverName || identity.code === approverCode)) return undefined;
  return loadReleaseSignature(document);
}
export async function releaseSignatureConfig() {
  const errors: string[] = [];
  const files: { filename: string; readable: boolean; width?: number; height?: number; sha256?: string }[] = [];
  for (const identity of signatureIdentities) {
    try { const signature = await loadReleaseSignature({ approverName: identity.name, approverPosition: identity.position }); files.push({ filename: identity.filename, readable: true, width: signature.width, height: signature.height, sha256: signature.sha256 }); }
    catch (error) { errors.push((error as Error).message); files.push({ filename: identity.filename, readable: false }); }
  }
  return { ready: !errors.length, errors, files };
}
