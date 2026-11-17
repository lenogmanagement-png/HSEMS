import assert from "node:assert/strict";
import { test } from "node:test";

test("deletion client distinguishes routing 404, missing record, auth, conflict, server and network errors", async () => {
  const { deleteIncident } = await import(new URL("../../../data-app/src/lib/incident-register-api.ts", import.meta.url).href);
  const originalFetch = globalThis.fetch;
  try {
    for (const [status, code, message] of [
      [400, "INVALID_INCIDENT_CONFIRMATION", "Confirm the warning and type the exact incident reference."],
      [401, "INCIDENT_AUTHENTICATION_REQUIRED", "Your session has expired. Please sign in again."],
      [403, "INCIDENT_DELETION_FORBIDDEN", "You are not authorized to delete incidents."],
      [404, "INCIDENT_NOT_FOUND", "Incident record not found. Refresh the register."],
      [409, "INCIDENT_ALREADY_DELETED", "Incident already deleted or changed by another user. Refresh the register."],
      [500, "INCIDENT_DELETION_FAILED", "Unable to delete the incident due to a server error. Refresh the register to verify its status before retrying."],
    ] as const) {
      globalThis.fetch = async () => new Response(JSON.stringify({ code, error: "CONFIDENTIAL SERVER DETAIL" }), { status, headers: { "content-type": "application/json" } });
      await assert.rejects(deleteIncident(42, "REFERENCE-42"), { status, message });
    }
    globalThis.fetch = async () => new Response("Cannot DELETE /api/hse/incidents/42", { status: 404 });
    await assert.rejects(deleteIncident(42, "REFERENCE-42"), /Incident deletion is currently unavailable/);
    globalThis.fetch = async () => { throw new TypeError("failed to fetch"); };
    await assert.rejects(deleteIncident(42, "REFERENCE-42"), /Network error/);
    await assert.rejects(deleteIncident(Number.NaN, "REFERENCE-42"), /Invalid incident ID/);
    globalThis.fetch = async (url, options) => {
      assert.equal(url, "/api/hse/incidents/42");
      assert.equal(options?.method, "DELETE");
      assert.equal(options?.credentials, "include");
      assert.deepEqual(JSON.parse(String(options?.body)), { referenceNo: "REFERENCE-42", warningConfirmed: true });
      return Response.json({ id: 42, deleted: true });
    };
    assert.deepEqual(await deleteIncident(42, "REFERENCE-42"), { id: 42, deleted: true });
    globalThis.fetch = async () => new Response("<html>Unexpected frontend fallback</html>");
    await assert.rejects(deleteIncident(42, "REFERENCE-42"), /deletion response could not be verified/);
  } finally { globalThis.fetch = originalFetch; }
});
