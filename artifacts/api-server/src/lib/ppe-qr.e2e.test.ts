import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { chromium } from "playwright-core";

test(
  "PPE QR collection: isolated development database, public mobile form, authorized atomic handover and existing ledger",
  { timeout: 240000 },
  async (t) => {
    const root = path.resolve(import.meta.dirname, "../../../.."),
      dir = mkdtempSync(path.join(tmpdir(), "ppe-qr-test-")),
      pgData = path.join(dir, "postgres");
    let started = false,
      pool: pg.Pool | undefined,
      runtimePool: pg.Pool | undefined;
    let server: ReturnType<import("express").Express["listen"]> | undefined,
      vite: ChildProcess | undefined,
      browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      execFileSync(
        "initdb",
        ["-D", pgData, "-U", "ppe_qr_test", "--auth=trust", "--no-locale"],
        { stdio: "pipe" },
      );
      execFileSync(
        "pg_ctl",
        [
          "-D",
          pgData,
          "-l",
          path.join(dir, "pg.log"),
          "-o",
          `-k ${dir} -p 55481 -c listen_addresses=''`,
          "-w",
          "start",
        ],
        { stdio: "pipe" },
      );
      started = true;
      const url = new URL("postgresql://ppe_qr_test@127.0.0.1:55481/postgres");
      url.searchParams.set("host", dir);
      Object.assign(process.env, {
        APP_DATABASE_URL: url.href,
        DATABASE_URL: url.href,
        NODE_ENV: "development",
        PREVIEW_OPEN_ACCESS: "false",
        PPE_QR_PII_KEY: randomBytes(32).toString("hex"),
        LOG_LEVEL: "silent",
      });
      execFileSync(
        "pnpm",
        ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"],
        { cwd: root, env: process.env, stdio: "pipe" },
      );
      pool = new pg.Pool({ connectionString: url.href });
      // Reproduce the exact recorded migration state that stopped the real
      // development API. Never rewrite its checksum to accept modified SQL.
      const frozen016 = readFileSync(
        path.join(root, "lib/db/migrations/016_hse_ppe_stock_adjustments.sql"),
        "utf8",
      );
      const appliedHash =
        "32e8b56c42a6862b41b8002a3974c8692a483d7caa78ff6b718f1f7db655c7a3";
      assert.equal(
        createHash("sha256").update(frozen016).digest("hex"),
        appliedHash,
      );
      await pool.query(frozen016);
      await pool.query(
        "CREATE TABLE hse_application_migrations(name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())",
      );
      await pool.query(
        "INSERT INTO hse_application_migrations(name,sha256) VALUES($1,$2)",
        ["016_hse_ppe_stock_adjustments", appliedHash],
      );
      runtimePool = (await import("@workspace/db")).pool;
      await (
        await import("./startup-migrations")
      ).applyStartupMigrations(runtimePool);
      await pool.query(`INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,department,status,role,module_access,module_view_only) VALUES
      (1,'Synthetic','HSE Admin','qr-hse@example.test','!test','','lenog','Operation','approved','hse_super_admin','{hse}','{}'),
      (2,'Synthetic','Editor','qr-edit@example.test','!test','','lenog','Operation','approved','user','{hse}','{}'),
      (3,'Synthetic','Reader','qr-read@example.test','!test','','lenog','Operation','approved','user','{hse}','{hse}'),
      (4,'Synthetic','Pending','qr-pending@example.test','!test','','lenog','Operation','pending','super_admin','{hse}','{}');
      INSERT INTO sessions(token,user_id,expires_at) SELECT 'ppe-qr-test-'||id,id,now()+interval '1 hour' FROM users;
      INSERT INTO contracts(id,ctr_number,description,cancelled,parent_contract_id,contract_end_date) VALUES
      (1,'CTR-1','Synthetic Contract',false,NULL,'2099-12-31'),(2,'CTR-CANCEL','Cancelled Contract',true,NULL,NULL),
      (3,'CTR-SRF','Child SRF',false,1,NULL),(4,'CTR-EXPIRED','Expired Contract',false,NULL,'2000-01-01'),(5,'CTR-1','Duplicate Code Contract',false,NULL,NULL);
      INSERT INTO safe_manhours_projects(id,name,project_reference,contract_id,project_status) VALUES
      (1,'Synthetic External','EXT-A',NULL,'ongoing'),(2,'Cancelled External','EXT-C',NULL,'cancelled');
      INSERT INTO hse_manpower(id,name,nric,phone,position,specification,employee_id,contract_attached_to)
      VALUES(1,'Synthetic Known','900101-01-1234','0123456789','Worker','plant_entry',321,'CTR-1');
      INSERT INTO hse_manpower_database(id,name,nric,phone,position,specification)
      VALUES(1,'Synthetic Master','PASSPORT88','0123456789','Worker','plant_entry');
      INSERT INTO hse_ppe_items(id,name,unit,item_class,min_stock,reorder_level,active) VALUES
      (1,'Synthetic QR Helmet','pcs','returnable',2,4,1),(2,'Synthetic QR Gloves','pair','consumable',1,2,1),
      (3,'Synthetic Empty Box','box','consumable',0,0,1),(4,'Synthetic Archived','pcs','returnable',0,0,0);
      INSERT INTO hse_ppe_receipts(item_id,quantity) VALUES(1,10),(2,5),(4,50);
      INSERT INTO hse_ppe_issuance(item_id,holder_name,quantity) VALUES(1,'Synthetic Historical Holder',2);`);
      const oldRows = (
        await pool.query(
          "SELECT to_jsonb(r) AS row FROM hse_ppe_receipts r UNION ALL SELECT to_jsonb(i) FROM hse_ppe_issuance i",
        )
      ).rows;
      const manpowerBefore = (
        await pool.query(
          "SELECT to_jsonb(r) AS row FROM hse_manpower r UNION ALL SELECT to_jsonb(m) FROM hse_manpower_database m",
        )
      ).rows;
      const app = (await import("../app")).default;
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const req = async (
        pathname: string,
        method = "GET",
        body?: unknown,
        user: number | null = 1,
      ) =>
        fetch(`${origin}/api${pathname}`, {
          method,
          headers: {
            "Content-Type": "application/json",
            ...(user === null ? {} : { Cookie: `session=ppe-qr-test-${user}` }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      const json = async (
        pathname: string,
        method = "GET",
        body?: unknown,
        user: number | null = 1,
      ): Promise<any> => {
        const res = await req(pathname, method, body, user);
        assert.ok(res.ok, `${res.status}: ${await res.clone().text()}`);
        return res.json();
      };
      const snapshot = () => json("/hse/ppe/items/1/stock-snapshot");
      const initial = await snapshot();
      await json("/hse/ppe/items/1", "PATCH", {
        stockAdjustment: {
          previousQuantity: 8,
          newQuantity: 10,
          expectedRevision: initial.revision,
          reason: "Synthetic opening correction",
          requestId: randomUUID(),
          locationId: null,
        },
      });
      const adjustmentBefore = (
        await pool.query("SELECT * FROM hse_ppe_adjustments")
      ).rows;
      vite = spawn(
        process.execPath,
        [
          path.join(root, "artifacts/data-app/node_modules/vite/bin/vite.js"),
          "--host",
          "127.0.0.1",
        ],
        {
          cwd: path.join(root, "artifacts/data-app"),
          env: {
            ...process.env,
            PORT: "24481",
            BASE_PATH: "/",
            API_PROXY_TARGET: origin,
          },
          stdio: "ignore",
        },
      );
      const ui = "http://127.0.0.1:24481";
      process.env.HSE_PUBLIC_APP_URL = ui;
      for (let attempt = 0; ; attempt++) {
        try {
          if ((await fetch(ui)).ok) break;
        } catch {}
        if (attempt > 100) throw new Error("Vite failed to start");
        await new Promise((r) => setTimeout(r, 200));
      }
      let config: any,
        token: string,
        meta: any,
        payload: any,
        requestId: string,
        reference: string;
      await t.test(
        "QR generation verifies the public application and requires configuration and authorization",
        async () => {
          for (const user of [null, 2, 3, 4])
            assert.ok(
              [401, 403].includes(
                (await req("/hse/ppe/qr/config/generate", "POST", {}, user))
                  .status,
              ),
            );
          delete process.env.HSE_PUBLIC_APP_URL;
          assert.equal(
            (await req("/hse/ppe/qr/config/generate", "POST")).status,
            503,
          );
          process.env.HSE_PUBLIC_APP_URL = "https://preview.replit.dev";
          assert.equal(
            (await req("/hse/ppe/qr/config/generate", "POST")).status,
            503,
          );
          process.env.HSE_PUBLIC_APP_URL = ui;
          const key = process.env.PPE_QR_PII_KEY;
          delete process.env.PPE_QR_PII_KEY;
          assert.equal(
            (await req("/hse/ppe/qr/config/generate", "POST")).status,
            503,
          );
          process.env.PPE_QR_PII_KEY = key;
          config = await json("/hse/ppe/qr/config/generate", "POST");
          assert.equal(config.active, true);
          assert.ok(config.verifiedAt);
          token = (
            await pool!.query("SELECT token FROM hse_ppe_qr_config WHERE id=1")
          ).rows[0].token;
          assert.equal(config.url, `${ui}/ppe/collection`);
          assert.match(token, /^[a-f0-9]{64}$/);
          assert.equal(
            (await json("/hse/ppe/qr/config/generate", "POST")).url,
            config.url,
            "only one stable QR",
          );
        },
      );
      await t.test(
        "public choices use existing stock and valid contracts without internal IDs or PII",
        async () => {
          meta = await json("/public/ppe-collection", "GET", undefined, null);
          const legacy = await json(
            `/public/ppe-collection/${token}`,
            "GET",
            undefined,
            null,
          );
          assert.deepEqual(legacy.items, meta.items);
          assert.deepEqual(legacy.contracts, meta.contracts);
          assert.equal(meta.items.length, 3);
          assert.equal(
            meta.items.find((i: any) => i.name === "Synthetic QR Helmet")
              .available,
            10,
          );
          assert.equal(
            meta.items.find((i: any) => i.name === "Synthetic Empty Box")
              .available,
            0,
          );
          assert.equal(meta.contracts.length, 3);
          assert.ok(
            meta.contracts.some((c: any) =>
              c.label.includes("Synthetic External"),
            ),
          );
          assert.ok(
            meta.contracts.some((c: any) => c.label.includes("Duplicate Code")),
          );
          for (const row of [...meta.items, ...meta.contracts]) {
            assert.equal(row.id, undefined);
            assert.match(row.key, /^[a-f0-9]{64}$/);
          }
          const encoded = JSON.stringify(meta);
          for (const secret of [
            "900101",
            "0123456789",
            "employee_id",
            "manpower_id",
            "unit_cost",
            "Cancelled Contract",
            "Child SRF",
            "Expired Contract",
            "Synthetic Archived",
          ])
            assert.ok(!encoded.includes(secret));
          assert.equal(
            (
              await req(
                "/public/ppe-collection/invalid",
                "GET",
                undefined,
                null,
              )
            ).status,
            404,
          );
          await new Promise((r) => setTimeout(r, 1600));
          payload = {
            submissionId: randomUUID(),
            challenge: meta.challenge,
            website: "",
            fullName: "Synthetic Known",
            identification: "900101-01-1234",
            phone: "0123456789",
            contractKey: meta.contracts.find((c: any) =>
              c.label.startsWith("Synthetic Contract"),
            ).key,
            lines: [
              {
                itemKey: meta.items.find(
                  (i: any) => i.name === "Synthetic QR Helmet",
                ).key,
                quantity: 3,
              },
              {
                itemKey: meta.items.find(
                  (i: any) => i.name === "Synthetic QR Gloves",
                ).key,
                quantity: 2,
              },
            ],
            confirmed: true,
          };
        },
      );
      await t.test(
        "server rejects malformed, abusive and overstock submissions",
        async () => {
          for (const overrides of [
            { confirmed: false },
            { identification: "" },
            { phone: "abc" },
            { contractKey: "a".repeat(64) },
            { website: "spam" },
            { challenge: "forged" },
            { lines: [{ ...payload.lines[0], quantity: 0 }] },
            { lines: [{ ...payload.lines[0], quantity: -1 }] },
            { lines: [{ ...payload.lines[0], quantity: 1.5 }] },
            { lines: [{ ...payload.lines[0], quantity: 11 }] },
            { lines: [payload.lines[0], payload.lines[0]] },
          ]) {
            assert.ok(
              [400, 409].includes(
                (
                  await req(
                    "/public/ppe-collection/requests",
                    "POST",
                    { ...payload, ...overrides },
                    null,
                  )
                ).status,
              ),
            );
          }
          const foreign = await fetch(
            `${origin}/api/public/ppe-collection/requests`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Origin: "https://untrusted.example",
              },
              body: JSON.stringify(payload),
            },
          );
          assert.equal(foreign.status, 403);
          const malformed = await fetch(
            `${origin}/api/public/ppe-collection/requests`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: '{"identification":"PRIVATE" nope',
            },
          );
          assert.equal(malformed.status, 400);
          assert.ok(!(await malformed.text()).includes("PRIVATE"));
          assert.equal((await snapshot()).quantity, 10);
        },
      );
      await t.test(
        "submission creates one pending request, encrypted details, safe matching, no stock deduction and no duplicate profiles",
        async () => {
          const result = await json(
            "/public/ppe-collection/requests",
            "POST",
            payload,
            null,
          );
          reference = result.reference;
          assert.equal(result.status, "pending");
          assert.equal(result.identification, undefined);
          assert.equal(result.phone, undefined);
          assert.equal((await snapshot()).quantity, 10);
          const rows = (
            await pool!.query(
              "SELECT * FROM hse_ppe_qr_requests WHERE reference=$1",
              [reference],
            )
          ).rows;
          requestId = rows[0].id;
          assert.equal(rows[0].manpower_id, 1);
          assert.equal(rows[0].manpower_database_id, null);
          assert.ok(!rows[0].identity_encrypted.includes("900101"));
          assert.ok(!rows[0].phone_encrypted.includes("0123456789"));
          assert.deepEqual(
            (
              await pool!.query(
                "SELECT to_jsonb(r) AS row FROM hse_manpower r UNION ALL SELECT to_jsonb(m) FROM hse_manpower_database m",
              )
            ).rows,
            manpowerBefore,
          );
          const retries = await Promise.all([
            req("/public/ppe-collection/requests", "POST", payload, null),
            req("/public/ppe-collection/requests", "POST", payload, null),
          ]);
          assert.deepEqual(
            retries.map((r) => r.status),
            [200, 200],
          );
          assert.equal(
            (
              await req(
                "/public/ppe-collection/requests",
                "POST",
                { ...payload, submissionId: randomUUID() },
                null,
              )
            ).status,
            409,
          );
          assert.equal(
            (
              await req(
                "/public/ppe-collection/requests",
                "POST",
                { ...payload, fullName: "Changed Identity" },
                null,
              )
            ).status,
            409,
          );
          const detail = await json(`/hse/ppe/qr/requests/${requestId}`);
          assert.equal(detail.identification, "••••1234");
          assert.equal(detail.phone, "••••6789");
        },
      );
      await t.test(
        "only authorized staff can confirm actual handover; issuance is atomic and replay-safe",
        async () => {
          for (const user of [null, 2, 3, 4])
            assert.ok(
              [401, 403].includes(
                (
                  await req(
                    `/hse/ppe/qr/requests/${requestId}/decision`,
                    "POST",
                    { action: "confirm", handoverConfirmed: true },
                    user,
                  )
                ).status,
              ),
            );
          assert.equal(
            (
              await req(`/hse/ppe/qr/requests/${requestId}/decision`, "POST", {
                action: "confirm",
              })
            ).status,
            400,
          );
          const results = await Promise.all([
            req(`/hse/ppe/qr/requests/${requestId}/decision`, "POST", {
              action: "confirm",
              handoverConfirmed: true,
            }),
            req(`/hse/ppe/qr/requests/${requestId}/decision`, "POST", {
              action: "confirm",
              handoverConfirmed: true,
            }),
          ]);
          assert.deepEqual(
            results.map((r) => r.status),
            [200, 200],
          );
          assert.equal((await snapshot()).quantity, 7);
          const issued = await json("/hse/ppe/issuance");
          const qr = issued.filter((r: any) => r.qrRequestId === requestId);
          assert.equal(qr.length, 2);
          for (const row of qr) {
            assert.equal(row.issuanceMethod, "QR");
            assert.equal(row.issuanceReference, reference);
            assert.equal(row.manpowerId, 1);
            assert.equal(row.employeeId, 321);
            assert.equal(row.contractAttachedTo, "CTR-1");
            assert.equal(row.confirmedBy, 1);
            assert.ok(row.issuedAt);
            assert.equal(row.batchId, requestId);
          }
          const events = await json(`/hse/ppe/qr/requests/${requestId}`);
          assert.deepEqual(
            events.events.map((e: any) => e.action),
            ["SUBMITTED", "ISSUED"],
          );
          const limited = await json("/hse/ppe/issuance", "GET", undefined, 2);
          const masked = limited.find((r: any) => r.qrRequestId === requestId);
          assert.equal(masked.nric, "••••1234");
          assert.equal(masked.phone, "••••6789");
          const csv = await (await req("/hse/ppe/qr/export")).text();
          assert.ok(csv.includes(reference));
          assert.ok(!csv.includes("900101") && !csv.includes("0123456789"));
        },
      );
      const submitPerson = async (
        name: string,
        identification: string,
        lines = payload.lines,
      ) => {
        const result = await json(
          "/public/ppe-collection/requests",
          "POST",
          {
            ...payload,
            submissionId: randomUUID(),
            fullName: name,
            identification,
            lines,
          },
          null,
        );
        return (
          await pool!.query(
            "SELECT * FROM hse_ppe_qr_requests WHERE reference=$1",
            [result.reference],
          )
        ).rows[0];
      };
      await t.test(
        "unknown workers remain request-only, master matches link, cancellation/rejection never deduct",
        async () => {
          const unknown = await submitPerson(
            "Synthetic Unknown",
            "PASSPORT99",
            [{ ...payload.lines[0], quantity: 1 }],
          );
          assert.equal(unknown.manpower_id, null);
          assert.equal(unknown.manpower_database_id, null);
          assert.equal(
            (
              await req(`/hse/ppe/qr/requests/${unknown.id}/decision`, "POST", {
                action: "cancel",
              })
            ).status,
            400,
          );
          await json(`/hse/ppe/qr/requests/${unknown.id}/decision`, "POST", {
            action: "cancel",
            reason: "Worker not collecting",
          });
          assert.equal((await snapshot()).quantity, 7);
          assert.equal(
            (
              await req(`/hse/ppe/qr/requests/${unknown.id}/decision`, "POST", {
                action: "confirm",
                handoverConfirmed: true,
              })
            ).status,
            409,
          );
          const master = await submitPerson("Synthetic Master", "PASSPORT88", [
            { ...payload.lines[0], quantity: 1 },
          ]);
          assert.equal(master.manpower_database_id, 1);
          await json(`/hse/ppe/qr/requests/${master.id}/decision`, "POST", {
            action: "reject",
            reason: "Synthetic rejection",
          });
          assert.equal((await snapshot()).quantity, 7);
          assert.deepEqual(
            (
              await pool!.query(
                "SELECT to_jsonb(r) AS row FROM hse_manpower r UNION ALL SELECT to_jsonb(m) FROM hse_manpower_database m",
              )
            ).rows,
            manpowerBefore,
          );
        },
      );
      await t.test(
        "concurrent handovers cannot overdraw; multi-item failure rolls back every line",
        async () => {
          const first = await submitPerson("Synthetic Race One", "RACEONE01", [
            { ...payload.lines[0], quantity: 6 },
          ]);
          const second = await submitPerson("Synthetic Race Two", "RACETWO02", [
            { ...payload.lines[0], quantity: 6 },
          ]);
          const results = await Promise.all(
            [first, second].map((r) =>
              req(`/hse/ppe/qr/requests/${r.id}/decision`, "POST", {
                action: "confirm",
                handoverConfirmed: true,
              }),
            ),
          );
          assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
          assert.equal((await snapshot()).quantity, 1);
          const multi = await submitPerson("Synthetic Atomic", "ATOMIC001", [
            { ...payload.lines[0], quantity: 1 },
            { ...payload.lines[1], quantity: 2 },
          ]);
          const gloves = await json("/hse/ppe/items/2/stock-snapshot");
          await json("/hse/ppe/items/2", "PATCH", {
            stockAdjustment: {
              previousQuantity: gloves.quantity,
              newQuantity: 0,
              expectedRevision: gloves.revision,
              reason: "Synthetic damage",
              requestId: randomUUID(),
              locationId: null,
            },
          });
          assert.equal(
            (
              await req(`/hse/ppe/qr/requests/${multi.id}/decision`, "POST", {
                action: "confirm",
                handoverConfirmed: true,
              })
            ).status,
            409,
          );
          assert.equal((await snapshot()).quantity, 1);
          assert.equal(
            (
              await pool!.query(
                "SELECT count(*)::int AS n FROM hse_ppe_issuance WHERE qr_request_id=$1",
                [multi.id],
              )
            ).rows[0].n,
            0,
          );
          const inactive = await submitPerson(
            "Synthetic Inactive",
            "INACTIVE01",
            [{ ...payload.lines[0], quantity: 1 }],
          );
          await pool!.query("UPDATE hse_ppe_items SET active=0 WHERE id=1");
          assert.equal(
            (
              await req(
                `/hse/ppe/qr/requests/${inactive.id}/decision`,
                "POST",
                { action: "confirm", handoverConfirmed: true },
              )
            ).status,
            409,
          );
          await pool!.query("UPDATE hse_ppe_items SET active=1 WHERE id=1");
        },
      );
      await t.test(
        "returnable QR holdings retain return tracking; historic records and adjustments cannot be rewritten",
        async () => {
          const [holding] = (
            await pool!.query(
              "SELECT id FROM hse_ppe_issuance WHERE qr_request_id=$1 AND item_id=1",
              [requestId],
            )
          ).rows;
          await json(`/hse/ppe/issuance/${holding.id}`, "PATCH", {
            returned: true,
            returnedDate: "2026-11-27",
            returnCondition: "Good",
            returnRemark: "Synthetic return",
          });
          assert.equal(
            (await snapshot()).quantity,
            1,
            "existing returns do not restock new PPE",
          );
          assert.equal(
            (
              await req(`/hse/ppe/issuance/${holding.id}`, "PATCH", {
                quantity: 100,
              })
            ).status,
            409,
          );
          assert.equal(
            (await req(`/hse/ppe/issuance/${holding.id}`, "DELETE")).status,
            409,
          );
          for (const statement of [
            "DELETE FROM hse_ppe_qr_audit",
            "UPDATE hse_ppe_qr_lines SET quantity=999",
            "DELETE FROM hse_ppe_qr_requests",
            `UPDATE hse_ppe_issuance SET quantity=0 WHERE qr_request_id='${requestId}'`,
          ])
            await assert.rejects(pool!.query(statement));
          assert.deepEqual(
            (
              await pool!.query(
                "SELECT to_jsonb(r) AS row FROM hse_ppe_receipts r UNION ALL SELECT to_jsonb(i) FROM hse_ppe_issuance i WHERE qr_request_id IS NULL",
              )
            ).rows,
            oldRows,
          );
          assert.deepEqual(
            (
              await pool!.query(
                "SELECT * FROM hse_ppe_adjustments ORDER BY id LIMIT 1",
              )
            ).rows,
            adjustmentBefore,
          );
          assert.equal(
            (await json(`/hse/ppe/qr/requests/${requestId}`)).events.at(-1)
              .action,
            "RETURN_RECORDED",
          );
        },
      );
      await t.test(
        "contract cancellation and changed units require a new request review",
        async () => {
          const pending = await submitPerson(
            "Synthetic Changed Contract",
            "CONTRACT01",
            [{ ...payload.lines[0], quantity: 1 }],
          );
          await pool!.query("UPDATE contracts SET cancelled=true WHERE id=1");
          assert.equal(
            (
              await req(`/hse/ppe/qr/requests/${pending.id}/decision`, "POST", {
                action: "confirm",
                handoverConfirmed: true,
              })
            ).status,
            409,
          );
          await pool!.query("UPDATE contracts SET cancelled=false WHERE id=1");
          await pool!.query("UPDATE hse_ppe_items SET unit='box' WHERE id=1");
          assert.equal(
            (
              await req(`/hse/ppe/qr/requests/${pending.id}/decision`, "POST", {
                action: "confirm",
                handoverConfirmed: true,
              })
            ).status,
            409,
          );
          await pool!.query("UPDATE hse_ppe_items SET unit='pcs' WHERE id=1");
          assert.equal((await snapshot()).quantity, 1);
          await json(`/hse/ppe/qr/requests/${pending.id}/decision`, "POST", {
            action: "reject",
            reason: "Item details changed",
          });
        },
      );
      // Replenish through a new receipt for the mobile workflow, never by replacing balances.
      await json("/hse/ppe/receipts", "POST", { itemId: 1, quantity: 5 });
      await t.test(
        "mobile three-step form, QR image download, admin handover and request history",
        async () => {
          // Reset only ephemeral rate buckets in this synthetic cluster after abuse tests.
          await pool!.query("DELETE FROM hse_ppe_qr_rate_limits");
          browser = await chromium.launch({
            executablePath:
              process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
              "/repl/tools/bin/chromium",
            headless: true,
            args: ["--no-sandbox"],
          });
          const admin = await browser.newContext({
            acceptDownloads: true,
            permissions: ["clipboard-read", "clipboard-write"],
          });
          await admin.addCookies([
            { name: "session", value: "ppe-qr-test-1", url: ui },
          ]);
          const staff = await admin.newPage();
          await staff.goto(`${ui}/hse/ppe`);
          // Pages load on demand, so wait for the page to render its tabs.
          await staff.getByRole("tab").first().waitFor();
          assert.deepEqual(await staff.getByRole("tab").allTextContents(), [
            "Stock",
            "QR PPE Collection",
            "Issuance Register",
            "PPE Verification",
          ]);
          assert.equal(
            await staff
              .getByRole("heading", { name: "QR Code Management", exact: true })
              .count(),
            0,
          );
          await staff
            .getByRole("tab", { name: "QR PPE Collection", exact: true })
            .click();
          await staff
            .getByRole("heading", { name: "PPE QR Collection", exact: true })
            .waitFor();
          await staff
            .getByRole("button", { name: "View QR Code", exact: true })
            .click();
          await staff.getByAltText("LENOG PPE collection QR code").waitFor();
          await staff.keyboard.press("Escape");
          await staff
            .getByRole("button", { name: "Copy QR Link", exact: true })
            .click();
          assert.equal(
            await staff.evaluate("navigator.clipboard.readText()"),
            config.url,
          );
          const download = staff.waitForEvent("download");
          await staff
            .getByRole("button", { name: "Download QR Code", exact: true })
            .click();
          assert.equal(
            (await download).suggestedFilename(),
            "lenog-ppe-collection-qr.png",
          );
          const mobile = await browser.newContext({
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
          });
          const worker = await mobile.newPage();
          const pageErrors: string[] = [];
          worker.on("pageerror", (e) => pageErrors.push(e.message));
          await worker.goto(config.url);
          await worker
            .getByRole("heading", {
              name: "LENOG PPE COLLECTION FORM",
              exact: true,
            })
            .waitFor();
          assert.ok(!worker.url().includes("login"));
          await worker
            .getByLabel("Full Name", { exact: true })
            .fill("Synthetic Mobile Worker");
          await worker
            .getByLabel("NRIC / Passport Number", { exact: true })
            .fill("MOBILE001");
          await worker
            .getByLabel("Phone Number", { exact: true })
            .fill("0191234567");
          await worker
            .getByLabel("Contract Attached To", { exact: true })
            .selectOption(payload.contractKey);
          await worker
            .getByRole("button", { name: "Next: Select PPE", exact: true })
            .click();
          await worker
            .getByText("Out of Stock", { exact: false })
            .first()
            .waitFor();
          await worker
            .getByLabel("Quantity to Collect — Synthetic QR Helmet", {
              exact: true,
            })
            .fill("2");
          await worker
            .getByRole("button", { name: "Next: Review", exact: true })
            .click();
          await worker
            .getByRole("region", { name: "Collection summary" })
            .waitFor();
          assert.equal(
            await worker
              .getByRole("button", {
                name: "Submit Collection Request",
                exact: true,
              })
              .isDisabled(),
            true,
          );
          await worker.getByRole("checkbox").check();
          const submitted = worker.waitForResponse(
            (r) =>
              r.url().endsWith("/requests") && r.request().method() === "POST",
          );
          await worker
            .getByRole("button", {
              name: "Submit Collection Request",
              exact: true,
            })
            .click();
          const submittedResponse = await submitted;
          assert.equal(
            submittedResponse.status(),
            201,
            await submittedResponse.text(),
          );
          await worker
            .getByRole("heading", { name: "Pending Collection", exact: true })
            .waitFor();
          assert.equal((await snapshot()).quantity, 6);
          await staff
            .getByRole("button", { name: "Refresh Requests", exact: true })
            .click();
          const row = staff
            .getByRole("row")
            .filter({ hasText: "Synthetic Mobile Worker" });
          await row
            .getByRole("button", { name: "Confirm Handover", exact: true })
            .click();
          await staff
            .getByRole("checkbox", {
              name: "I have physically handed over all listed PPE and verified the worker and contract.",
              exact: true,
            })
            .check();
          const response = staff.waitForResponse(
            (r) =>
              r.url().endsWith("/decision") && r.request().method() === "POST",
          );
          await staff
            .getByRole("button", {
              name: "Confirm Physical Handover",
              exact: true,
            })
            .click();
          assert.equal((await response).status(), 200);
          await staff.waitForFunction(
            `[...document.querySelectorAll('tr')].some(r=>r.textContent.includes('Synthetic Mobile Worker')&&r.textContent.includes('issued'))`,
          );
          assert.equal((await snapshot()).quantity, 4);
          await row
            .getByRole("button", { name: "View History", exact: true })
            .click();
          await staff
            .getByRole("heading", { name: "PPE Issuance History", exact: true })
            .waitFor();
          await staff.getByText("ISSUED", { exact: false }).first().waitFor();
          await staff
            .getByRole("button", { name: "Close", exact: true })
            .first()
            .click();
          await staff
            .getByRole("tab", { name: "Issuance Register", exact: true })
            .click();
          await staff
            .getByRole("row")
            .filter({ hasText: "Synthetic Mobile Worker" })
            .waitFor();
          assert.equal(
            await staff
              .getByRole("heading", { name: "QR Code Management", exact: true })
              .count(),
            0,
          );
          await staff
            .getByRole("tab", { name: "PPE Verification", exact: true })
            .click();
          await staff
            .getByRole("heading", { name: "PPE Verification", exact: true })
            .waitFor();
          await staff.getByRole("tab", { name: "Stock", exact: true }).click();
          await staff
            .getByRole("row")
            .filter({ hasText: "Synthetic QR Helmet" })
            .waitFor();
          assert.equal(
            await staff
              .getByRole("heading", { name: "QR Code Management", exact: true })
              .count(),
            0,
          );
          await worker.reload();
          assert.equal(
            await worker
              .getByLabel("NRIC / Passport Number", { exact: true })
              .inputValue(),
            "",
          );
          assert.deepEqual(pageErrors, []);
          await admin.close();
          await mobile.close();
        },
      );
      await t.test(
        "deactivation closes the existing public QR immediately; stable reactivation and rate limits",
        async () => {
          await json("/hse/ppe/qr/config", "PATCH", { active: false });
          assert.equal(
            (
              await req(
                `/public/ppe-collection/${token}`,
                "GET",
                undefined,
                null,
              )
            ).status,
            410,
          );
          assert.equal(
            (
              await req(
                "/public/ppe-collection/requests",
                "POST",
                payload,
                null,
              )
            ).status,
            410,
          );
          await json("/hse/ppe/qr/config", "PATCH", { active: true });
          assert.equal((await json("/hse/ppe/qr/config")).url, config.url);
          // Exhaust the server's socket bucket; forwarded IP spoofing cannot bypass it.
          const service = await import("node:crypto");
          const hash = service
            .createHash("sha256")
            .update("ppe-qr:submit:socket:127.0.0.1")
            .digest("hex");
          await pool!.query(
            "INSERT INTO hse_ppe_qr_rate_limits(key,attempts,expires_at) VALUES($1,300,now()+interval '1 minute') ON CONFLICT(key) DO UPDATE SET attempts=300,expires_at=now()+interval '1 minute'",
            [hash],
          );
          assert.equal(
            (
              await req(
                "/public/ppe-collection/requests",
                "POST",
                payload,
                null,
              )
            ).status,
            429,
          );
        },
      );
    } finally {
      await browser?.close();
      vite?.kill("SIGTERM");
      if (server) await new Promise<void>((r) => server!.close(() => r()));
      await runtimePool?.end();
      await pool?.end();
      if (started)
        execFileSync("pg_ctl", ["-D", pgData, "-m", "immediate", "stop"], {
          stdio: "pipe",
        });
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
