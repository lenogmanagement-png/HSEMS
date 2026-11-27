import assert from "node:assert/strict";
import { test } from "node:test";
const { ppeQrRequest } = await import(
  new URL("../../../data-app/src/lib/ppe-qr-api.ts", import.meta.url).href
);

test("PPE client distinguishes an unavailable proxy, invalid responses and authorization errors", async (t) => {
  const original = globalThis.fetch;
  try {
    await t.test(
      "plain proxy HTTP 500 reports backend startup rather than hiding the failure",
      async () => {
        globalThis.fetch = async () =>
          new Response("", {
            status: 500,
            headers: { "Content-Type": "text/plain" },
          });
        await assert.rejects(
          ppeQrRequest("/hse/ppe/qr/config"),
          /HTTP 500 without JSON.*backend startup/,
        );
      },
    );
    await t.test(
      "HTML HTTP 200 is never accepted as configuration data",
      async () => {
        globalThis.fetch = async () =>
          new Response("<html>wrong server</html>", {
            headers: { "Content-Type": "text/html" },
          });
        await assert.rejects(
          ppeQrRequest("/hse/ppe/qr/config"),
          /HTTP 200 without JSON/,
        );
      },
    );
    await t.test("network errors identify the unreachable API", async () => {
      globalThis.fetch = async () => {
        throw new TypeError("fetch failed");
      };
      await assert.rejects(
        ppeQrRequest("/hse/ppe/qr/config"),
        /PPE API is unreachable/,
      );
    });
    await t.test("JSON permission errors are preserved", async () => {
      globalThis.fetch = async () =>
        Response.json({ error: "Not authenticated" }, { status: 401 });
      await assert.rejects(
        ppeQrRequest("/hse/ppe/qr/config"),
        /Not authenticated/,
      );
    });
    await t.test(
      "valid public requests omit cookies and administrator requests retain authentication",
      async () => {
        const calls: unknown[] = [];
        globalThis.fetch = async (url, init) => {
          calls.push([url, init?.credentials]);
          return Response.json({ active: false });
        };
        assert.deepEqual(await ppeQrRequest("/public/ppe-collection"), {
          active: false,
        });
        await ppeQrRequest("/hse/ppe/qr/config");
        assert.deepEqual(calls, [
          ["/api/public/ppe-collection", "omit"],
          ["/api/hse/ppe/qr/config", "include"],
        ]);
      },
    );
  } finally {
    globalThis.fetch = original;
  }
});
