import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("the applied training migration remains byte-for-byte unchanged", async () => {
  // Existing databases have already recorded this checksum. Future schema
  // changes must use a new migration instead of editing the applied file.
  const sql = await readFile(
    new URL("../../../../lib/db/migrations/011_hse_training.sql", import.meta.url),
    "utf8",
  );
  assert.equal(
    createHash("sha256").update(sql).digest("hex"),
    "20e3c49adac903c21d76823787d09064c2263e768777bc79c705fbe0e001121d",
  );
});
