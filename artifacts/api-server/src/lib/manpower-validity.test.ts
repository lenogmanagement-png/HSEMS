import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPimsWhatsAppRequest, readPimsWhatsAppConfig } from "./pims-whatsapp";

const { getOgspExpiryStatus, getPimsExpiryStatus, malaysiaDateISO, parsePimsDate } = await import(
  new URL("../../../data-app/src/lib/manpower-validity.ts", import.meta.url).href
);

test("OGSP warning includes the threshold, month ends, expiry day and year changes", () => {
  assert.equal(getOgspExpiryStatus(null, "2026-02-28"), "not_applicable");
  assert.equal(getOgspExpiryStatus("2026-05-31", "2026-02-27"), "valid");
  assert.equal(getOgspExpiryStatus("2026-05-31", "2026-02-28"), "expiring_soon");
  assert.equal(getOgspExpiryStatus("2028-05-31", "2028-02-28"), "valid");
  assert.equal(getOgspExpiryStatus("2028-05-31", "2028-02-29"), "expiring_soon");
  assert.equal(getOgspExpiryStatus("2027-01-15", "2026-10-14"), "valid");
  assert.equal(getOgspExpiryStatus("2027-01-15", "2026-10-15"), "expiring_soon");
  assert.equal(getOgspExpiryStatus("2027-01-15", "2027-01-15"), "expiring_soon");
  assert.equal(getOgspExpiryStatus("2027-01-15", "2027-01-16"), "expired");
  assert.equal(malaysiaDateISO(new Date("2026-02-27T16:00:00Z")), "2026-02-28");
});

test("PIMS validates manual dates and keeps its 30-day warning", () => {
  assert.equal(parsePimsDate("29/02/2028"), "2028-02-29");
  for (const input of ["29/02/2026", "31/04/2026", "1/02/2026", "2026-02-01", "31/01/0000", ""]) {
    assert.equal(parsePimsDate(input), null);
  }
  assert.equal(getPimsExpiryStatus("2027-01-31", "2026-12-31"), "valid");
  assert.equal(getPimsExpiryStatus("2027-01-31", "2027-01-01"), "expiring_soon");
  assert.equal(getPimsExpiryStatus("2027-01-31", "2027-02-01"), "expired");
});

test("WhatsApp uses a server-side template request with no network I/O", async () => {
  assert.equal(readPimsWhatsAppConfig({}), null);
  const config = readPimsWhatsAppConfig({
    PIMS_WHATSAPP_ACCESS_TOKEN: "synthetic-token",
    PIMS_WHATSAPP_PHONE_NUMBER_ID: "123",
    PIMS_WHATSAPP_GRAPH_VERSION: "v99.0",
    PIMS_WHATSAPP_TEMPLATE_NAME: "pims_expiry",
    PIMS_WHATSAPP_TEMPLATE_LANGUAGE: "en",
  });
  assert.ok(config);
  const request = buildPimsWhatsAppRequest(config, {
    recipientPhone: "+60123456789", employeeName: "Synthetic employee", expiryDate: "2027-01-01", remainingDays: 0,
  });
  assert.equal(request.url, "https://graph.facebook.com/v99.0/123/messages");
  assert.equal(request.headers.get("Authorization"), "Bearer synthetic-token");
  assert.deepEqual(await request.json(), {
    messaging_product: "whatsapp", to: "60123456789", type: "template",
    template: {
      name: "pims_expiry", language: { code: "en" },
      components: [{ type: "body", parameters: [
        { type: "text", text: "Synthetic employee" },
        { type: "text", text: "01/01/2027" },
        { type: "text", text: "0" },
      ] }],
    },
  });
});
