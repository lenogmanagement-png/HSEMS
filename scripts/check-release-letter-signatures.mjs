import fs from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const jpeg = require("jpeg-js");
for (const filename of ["02 Dwayne_LSB.jpg", "03 Faiq_LSB.jpg"]) {
  try {
    const data = await fs.readFile(new URL(`../server/private/release-letter-signatures/${filename}`, import.meta.url));
    const image = jpeg.decode(data, { tolerantDecoding: false, maxResolutionInMP: 10, maxMemoryUsageInMB: 64 });
    if (!image.width || !image.height) throw new Error();
    console.log(`Private Release Letter signature verified: ${filename} (${image.width}x${image.height} JPEG)`);
  } catch {
    console.error(`Release Letter signature configuration error: missing or unreadable private file ${filename}`);
    process.exitCode = 1;
  }
}
