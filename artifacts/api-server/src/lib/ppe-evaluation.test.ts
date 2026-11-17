import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import express from "express";
import { PPE_EVALUATION_VERSION, PPE_REPLACEMENT_ITEM_KEYS, preferredPpeAnswer, isPpeNonCompliant, requiresPpeRemark } from "@workspace/db/ppe-evaluation";

const expectedKeys = ["head.9", "eye_face.8", "foot.9", "hands.4", "body.6", "other.15"];
type SavedItem = { itemKey: string; compliance: string; evaluationVersion: number | null; remark: string | null };
type SavedPerson = { items: SavedItem[] };
type SavedInspection = { id: number; result: string; caseStatus: string | null; finding: string; manpower: SavedPerson[] };

for (const key of expectedKeys) test(`${key}: new No passes, Yes fails, N/A is neutral; legacy answers retain their meaning`, () => {
  assert.equal(preferredPpeAnswer(key), "no");
  assert.equal(isPpeNonCompliant(key, "no", 2), false);
  assert.equal(isPpeNonCompliant(key, "yes", 2), true);
  assert.equal(isPpeNonCompliant(key, "na", 2), false);
  assert.equal(requiresPpeRemark(key, "yes"), true);
  assert.equal(requiresPpeRemark(key, "no"), false);
  assert.equal(requiresPpeRemark(key, "na"), false);
  for (const version of [undefined, null, 1]) {
    assert.equal(isPpeNonCompliant(key, "yes", version), false);
    assert.equal(isPpeNonCompliant(key, "no", version), true);
  }
});

test("actual PPE API saves versioned findings/results, preserves history, and feeds stored-result dashboard counts", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "ppe-evaluation-test-"));
  const data = path.join(directory, "data");
  let started = false;
  let pool: pg.Pool | undefined;
  let applicationPool: pg.Pool | undefined;
  let server: ReturnType<express.Express["listen"]> | undefined;
  try {
    execFileSync("initdb", ["-D", data, "-U", "ppe_test", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", data, "-l", path.join(directory, "server.log"), "-o", `-k ${directory} -p 55442 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
    started = true;
    const url = new URL("postgresql://ppe_test@localhost:55442/postgres");
    url.searchParams.set("host", directory);
    process.env.APP_DATABASE_URL = url.toString();
    pool = new pg.Pool({ connectionString: url.toString() });
    await pool.query(`
      CREATE TABLE inspection_schedule (
        id serial PRIMARY KEY,contract_id integer,inspection_date date NOT NULL,type text NOT NULL DEFAULT 'routine',
        inspection_type text,work_activity text NOT NULL,location text,sub_location text,inspected_by text,
        inspection_time text,project_title text,led_by text,area text,prepared_by text,ref_no text,finding text NOT NULL,result text NOT NULL,
        corrective_action_immediate text,corrective_action_due_date date,preventive_action text,preventive_action_due_date date,
        case_status text,case_closed_at timestamptz,location_id integer,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
      CREATE TABLE ppe_inspection_manpower (id serial PRIMARY KEY,inspection_id integer REFERENCES inspection_schedule(id),
        name text,nric text,position text,sort_order integer DEFAULT 0,created_at timestamptz DEFAULT now());
      CREATE TABLE ppe_inspection_items (id serial PRIMARY KEY,manpower_id integer REFERENCES ppe_inspection_manpower(id),
        item_key text,compliance text,remark text,photo_file_name text,photo_original_name text,photo_mime_type text,
        photo_file_size integer,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),UNIQUE(manpower_id,item_key));
      CREATE TABLE open_action_items (id serial PRIMARY KEY, source_type text NOT NULL, source_inspection_id integer,
        source_boc_id integer, source_toolbox_meeting_id integer, title text NOT NULL, description text,
        item_action text, pic text, due_date date, assignee_user_id integer, assignees jsonb,
        priority text DEFAULT 'medium', previous_status text, current_status text DEFAULT 'yet_to_start', remark text,
        source_meeting_id integer, source_parking_lot_item_id integer, corrective_action text,
        corrective_action_due_date date, preventive_action text, preventive_action_due_date date,
        status text DEFAULT 'open', closed_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
      INSERT INTO inspection_schedule(id,inspection_date,work_activity,inspection_type,finding,result,ref_no)
        VALUES (9000,'2026-09-21','Synthetic legacy inspection','PPE Inspection','Saved legacy summary','fail','TEST-ONLY-LEGACY');
      INSERT INTO ppe_inspection_manpower(id,inspection_id,name,nric) VALUES (9000,9000,'Synthetic legacy worker','TEST-ONLY');
    `);
    for (const key of expectedKeys) await pool.query("INSERT INTO ppe_inspection_items(manpower_id,item_key,compliance,remark) VALUES(9000,$1,'no','Saved legacy remark')", [key]);
    const historicalSnapshot = async () => (await pool!.query(`
      SELECT to_jsonb(s) AS inspection,to_jsonb(p) AS person,
        (SELECT jsonb_agg(to_jsonb(i)-'evaluation_version' ORDER BY id) FROM ppe_inspection_items i WHERE manpower_id=9000) AS items
      FROM inspection_schedule s JOIN ppe_inspection_manpower p ON p.inspection_id=s.id WHERE s.id=9000
    `)).rows;
    const before = await historicalSnapshot();
    const checklistModule = new URL("../../../data-app/src/lib/ppe-checklist.ts", import.meta.url).href;
    const { PPE_CHECKLIST } = await import(checklistModule) as { PPE_CHECKLIST: { items: { key: string }[] }[] };
    const allKeys = PPE_CHECKLIST.flatMap(group => group.items.map(item => item.key));
    assert.equal(allKeys.length, 43);
    assert.deepEqual(PPE_REPLACEMENT_ITEM_KEYS, expectedKeys);
    assert.deepEqual([PPE_CHECKLIST[0].items[6].key, PPE_CHECKLIST[1].items[6].key, PPE_CHECKLIST[2].items[6].key,
      PPE_CHECKLIST[3].items[3].key, PPE_CHECKLIST[4].items[5].key, PPE_CHECKLIST[5].items[11].key], expectedKeys);
    for (const key of allKeys.filter(key => !expectedKeys.includes(key))) {
      assert.equal(preferredPpeAnswer(key), "yes");
      assert.equal(isPpeNonCompliant(key, "yes", 2), false);
      assert.equal(isPpeNonCompliant(key, "no", 2), true);
      assert.equal(requiresPpeRemark(key, "yes"), false);
      assert.equal(requiresPpeRemark(key, "no"), true);
      assert.equal(requiresPpeRemark(key, "na"), false);
    }
    const defaults = (): { itemKey: string; compliance: string; remark: string }[] => allKeys.map(itemKey => ({ itemKey, compliance: preferredPpeAnswer(itemKey), remark: "Synthetic saved remark" }));
    const person = () => ({ name: "Synthetic new worker", nric: "TEST-ONLY", items: defaults() });
    const { default: router } = await import("../routes/ppeInspections");
    applicationPool = (await import("@workspace/db")).pool;
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.user = { id: Number(req.headers["x-test-actor"] || 1), role: "super_admin", status: "approved" } as typeof req.user;
      if (req.headers["x-drop-response"]) {
        res.json = () => { res.destroy(); return res; };
      }
      next();
    });
    app.use("/api", router);
    app.use("/api", (await import("../routes/inspectionSchedule")).default);
    app.use((_error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(500).json({ error: "Synthetic test failure" }));
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const post = async (manpower: ReturnType<typeof person>[], submissionId?: string, extraHeaders = {}) => fetch(`${base}/api/hse/inspections/ppe`, {
      method: "POST", headers: { "content-type": "application/json", ...extraHeaders },
      body: JSON.stringify({ inspectionDate: "2026-10-22", manpower, submissionId, result: "pass", evaluationVersion: 1 }),
    });
    const notReady = await post([person()]);
    assert.equal(notReady.status, 503, "without metadata migration, no inspection may be written");
    assert.equal((await notReady.json() as { code: string }).code, "PPE_SCHEMA_NOT_READY");
    assert.equal((await pool.query("SELECT count(*) FROM inspection_schedule")).rows[0].count, "1");
    const runner = new URL("../../../../scripts/migrate-ppe-evaluation.mjs", import.meta.url);
    const inspect = () => JSON.parse(execFileSync(process.execPath, [runner.pathname, "--inspect"], { encoding: "utf8" }));
    const initialSchema = inspect();
    assert.equal(initialSchema.evaluation_column, null);
    assert.throws(() => execFileSync(process.execPath, [runner.pathname, "--apply", "--expected-target", "wrong-target"], { stdio: "pipe" }));
    assert.equal(inspect().evaluation_column, null, "incorrect target must never be migrated");
    const applyArgs = [runner.pathname, "--apply", "--expected-target", initialSchema.fingerprint, "--backup-dir", path.join(directory, "backups")];
    const applied = execFileSync(process.execPath, [...applyArgs, "--evaluation-only"], { encoding: "utf8" });
    const backup = JSON.parse(applied.trim().split("\n").at(-1)!).recovery_backup as string;
    assert.equal(statSync(backup).mode & 0o777, 0o600);
    assert.deepEqual(inspect().evaluation_column, { integer_type: true, nullable: true, default_value: null });
    assert.equal((await post([person()], randomUUID())).status, 503, "new retry-aware caller requires its additive receipt table");
    assert.equal((await pool.query("SELECT count(*) FROM ppe_inspection_items WHERE evaluation_version IS NOT NULL")).rows[0].count, "0");
    const evaluationOnlySave = await post([person()]);
    assert.equal(evaluationOnlySave.status, 201, "005 alone restores the existing deployed API's save path");
    assert.equal((await evaluationOnlySave.json() as SavedInspection).result, "pass");
    // Restore the synthetic pre-migration backup to a separate temporary DB.
    // This verifies recoverability without replacing any existing database.
    await pool.query("CREATE DATABASE ppe_backup_restore");
    const restoreUrl = new URL(url);
    restoreUrl.pathname = "/ppe_backup_restore";
    execFileSync("pg_restore", ["--exit-on-error", "--dbname", restoreUrl.toString(), backup], { stdio: "pipe" });
    const restored = new pg.Client({ connectionString: restoreUrl.toString() });
    await restored.connect();
    try {
      assert.equal((await restored.query("SELECT finding FROM inspection_schedule WHERE id=9000")).rows[0].finding, "Saved legacy summary");
      assert.equal((await restored.query("SELECT count(*) FROM ppe_inspection_items")).rows[0].count, "6");
      // A partially initialized retry table must not let IF NOT EXISTS hide an
      // unusable schema or commit the evaluation migration ahead of a failure.
      await restored.query("CREATE TABLE ppe_inspection_submissions(actor_id integer NOT NULL)");
      await restored.query("INSERT INTO ppe_inspection_submissions VALUES(77)");
      const restoreEnv = { ...process.env, APP_DATABASE_URL: restoreUrl.toString() };
      const partial = JSON.parse(execFileSync(process.execPath, [runner.pathname, "--inspect"], { encoding: "utf8", env: restoreEnv }));
      assert.equal(partial.retry_schema.present, true);
      assert.equal(partial.retry_schema.valid, false);
      assert.ok(partial.retry_schema.problems.includes("Missing actor/submission primary key"));
      assert.ok(partial.retry_schema.problems.includes("Missing inspection foreign key with ON DELETE CASCADE"));
      assert.throws(() => execFileSync(process.execPath, [runner.pathname, "--apply", "--expected-target", partial.fingerprint,
        "--backup-dir", path.join(directory, "partial-backups")], { stdio: "pipe", env: restoreEnv }), /retry table is incompatible/);
      assert.equal((await restored.query("SELECT count(*) FROM information_schema.columns WHERE table_name='ppe_inspection_items' AND column_name='evaluation_version'")).rows[0].count, "0");
      assert.deepEqual((await restored.query("SELECT * FROM ppe_inspection_submissions")).rows, [{ actor_id: 77 }]);
      assert.equal((await restored.query("SELECT count(*) FROM ppe_inspection_items")).rows[0].count, "6");
    } finally { await restored.end(); }
    execFileSync(process.execPath, applyArgs, { stdio: "pipe" });
    execFileSync(process.execPath, applyArgs, { stdio: "pipe" });
    assert.equal(inspect().retry_receipts_ready, true);
    assert.equal(inspect().retry_schema.valid, true);
    assert.deepEqual(await historicalSnapshot(), before);
    assert.equal((await pool.query("SELECT count(*) FROM ppe_inspection_items WHERE evaluation_version IS NOT NULL")).rows[0].count, "43", "repeated migrations preserve explicitly versioned new answers");
    const passResponse = await post([person()]);
    assert.equal(passResponse.status, 201);
    const passed = await passResponse.json() as SavedInspection;
    assert.equal(passed.result, "pass");
    assert.equal(passed.caseStatus, null);
    assert.equal(passed.finding, "No non-compliance. 43 items checked across 1 personnel.");
    assert.ok(passed.manpower[0].items.every(item => item.evaluationVersion === PPE_EVALUATION_VERSION));
    assert.equal((await pool.query("SELECT count(*) FROM open_action_items")).rows[0].count, "0");
    for (const key of expectedKeys) {
      // All empty representations must be rejected before any writes, including
      // when the only offending response belongs to a later worker.
      for (const remark of [undefined, null, "", "  \n\t"]) {
        const invalid = person();
        const item = invalid.items.find(item => item.itemKey === key)!;
        item.compliance = "yes";
        Object.assign(item, { remark });
        const beforeCount: string = (await pool.query("SELECT count(*) FROM inspection_schedule")).rows[0].count;
        const beforeActions: string = (await pool.query("SELECT count(*) FROM open_action_items")).rows[0].count;
        const rejected = await post([person(), invalid]);
        assert.equal(rejected.status, 400, `${key}: empty remark must fail`);
        const error = await rejected.json() as { error: string; issues: { path: unknown[] }[] };
        assert.match(error.error, /Remark is required/);
        assert.deepEqual(error.issues[0].path, ["manpower", 1, "items", allKeys.indexOf(key), "remark"]);
        assert.equal((await pool.query("SELECT count(*) FROM inspection_schedule")).rows[0].count, beforeCount);
        assert.equal((await pool.query("SELECT count(*) FROM open_action_items")).rows[0].count, beforeActions);
      }
      const worker = person();
      worker.items.find(item => item.itemKey === key)!.compliance = "yes";
      const response = await post([worker]);
      assert.equal(response.status, 201);
      const saved = await response.json() as SavedInspection;
      assert.equal(saved.result, "fail");
      assert.equal(saved.caseStatus, "open");
      assert.match(saved.finding, /^1 non-compliance out of 43/);
      const read = await (await fetch(`${base}/api/hse/inspections/${saved.id}/ppe`)).json() as SavedPerson[];
      const answer = read[0].items.find((item: { itemKey: string }) => item.itemKey === key);
      assert.ok(answer);
      assert.equal(answer.compliance, "yes");
      assert.equal(answer.evaluationVersion, 2);
      assert.equal(answer.remark, "Synthetic saved remark");
      assert.ok(saved.finding.includes(`${key}: Synthetic saved remark`));
      const action: { status: string; description: string }[] = (await pool.query("SELECT * FROM open_action_items WHERE source_inspection_id=$1", [saved.id])).rows;
      assert.equal(action.length, 1);
      assert.equal(action[0].status, "open");
      assert.equal(action[0].description, saved.finding);
      const edited = await fetch(`${base}/api/hse/inspections/${saved.id}`, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ result: "pass", finding: "Attempted manual override", inspectionType: "Site Inspection" }),
      });
      assert.equal(edited.status, 200);
      const unchanged = await edited.json() as SavedInspection;
      assert.equal(unchanged.result, "fail");
      assert.equal(unchanged.finding, saved.finding);
      assert.equal(unchanged.caseStatus, "open");
    }
    const multiple = [person(), person(), person()];
    for (const key of expectedKeys) multiple[1].items.find(item => item.itemKey === key)!.compliance = "yes";
    multiple[2].items.find(item => item.itemKey === "head.5")!.compliance = "no";
    const multi = await (await post(multiple)).json() as SavedInspection;
    assert.equal(multi.result, "fail");
    assert.equal(multi.manpower.length, 3);
    assert.match(multi.finding, /^7 non-compliances out of 129 items checked across 3 personnel/);
    const old = await (await fetch(`${base}/api/hse/inspections/9000/ppe`)).json() as SavedPerson[];
    assert.ok(old[0].items.every((item: { evaluationVersion: unknown }) => item.evaluationVersion === null));
    assert.deepEqual(await historicalSnapshot(), before);
    // Dashboard/reporting already consumes stored result; it must not reinterpret legacy answers.
    const totals = (await pool.query("SELECT count(*) FILTER (WHERE result='pass')::int AS passed,count(*) FILTER (WHERE result='fail')::int AS failed FROM inspection_schedule")).rows[0];
    assert.deepEqual(totals, { passed: 2, failed: 8 });
    const optional = person();
    for (const item of optional.items) item.remark = "";
    assert.equal((await post([optional])).status, 201, "No/default compliant answers need no remarks");
    for (const key of expectedKeys) optional.items.find(item => item.itemKey === key)!.compliance = "na";
    assert.equal((await post([optional])).status, 201, "N/A keeps its neutral, optional-remark behavior");
    for (const key of allKeys.filter(key => !expectedKeys.includes(key))) {
      const ordinary = person();
      const failed = ordinary.items.find(item => item.itemKey === key)!;
      failed.compliance = "no";
      for (const remark of [undefined, null, "", " \n\t "]) {
        Object.assign(failed, { remark });
        const beforeCount: string = (await pool.query("SELECT count(*) FROM inspection_schedule")).rows[0].count;
        const rejected = await post([person(), ordinary]);
        assert.equal(rejected.status, 400, `${key}: normal No requires a remark`);
        const error = await rejected.json() as { issues: { path: unknown[] }[] };
        assert.deepEqual(error.issues[0].path, ["manpower", 1, "items", allKeys.indexOf(key), "remark"]);
        assert.equal((await pool.query("SELECT count(*) FROM inspection_schedule")).rows[0].count, beforeCount);
      }
      failed.remark = `Normal item correction ${key}`;
      const ordinaryResponse = await post([ordinary], randomUUID());
      assert.equal(ordinaryResponse.status, 201);
      const saved = await ordinaryResponse.json() as SavedInspection;
      assert.equal(saved.result, "fail", `${key}: normal No fails, never reversed`);
      assert.equal(saved.caseStatus, "open");
      assert.match(saved.finding, /^1 non-compliance/);
      assert.ok(saved.finding.includes(`${key}: Normal item correction ${key}`));
      const stored = saved.manpower[0].items.find(item => item.itemKey === key)!;
      assert.equal(stored.compliance, "no");
      assert.equal(stored.evaluationVersion, 2);
      assert.equal(stored.remark, `Normal item correction ${key}`);
    }
    const normalWorkerFailure = [person(), person(), person()];
    normalWorkerFailure[1].items.find(item => item.itemKey === "head.5")!.compliance = "no";
    const normalMulti = await (await post(normalWorkerFailure)).json() as SavedInspection;
    assert.equal(normalMulti.result, "fail");
    assert.match(normalMulti.finding, /^1 non-compliance out of 129/);
    const normalTotals = (await pool.query("SELECT count(*) FILTER (WHERE result='pass')::int AS passed,count(*) FILTER (WHERE result='fail')::int AS failed FROM inspection_schedule")).rows[0];
    assert.deepEqual(normalTotals, { passed: 4, failed: 8 + (allKeys.length - expectedKeys.length) + 1 }, "reporting includes normal-item failures alongside the six exceptions");
    const oneFailure = [person(), person(), person()];
    oneFailure[2].items.find(item => item.itemKey === "other.15")!.compliance = "yes";
    const single = await (await post(oneFailure)).json() as SavedInspection;
    assert.equal(single.result, "fail");
    assert.match(single.finding, /^1 non-compliance out of 129/);
    assert.equal(single.caseStatus, "open");
    const counts = async () => (await pool!.query(`SELECT
      (SELECT count(*)::int FROM inspection_schedule) AS inspections,
      (SELECT count(*)::int FROM ppe_inspection_manpower) AS workers,
      (SELECT count(*)::int FROM ppe_inspection_items) AS answers,
      (SELECT count(*)::int FROM open_action_items) AS actions`)).rows[0];
    const beforeRetry = await counts();
    const retryId = randomUUID();
    const parallel = await Promise.all([post(oneFailure, retryId), post(oneFailure, retryId)]);
    const retryRecords = await Promise.all(parallel.map(async response => {
      assert.equal(response.status, 201);
      return await response.json() as SavedInspection;
    }));
    assert.equal(retryRecords[0].id, retryRecords[1].id);
    assert.deepEqual(await counts(), { inspections: beforeRetry.inspections + 1,
      workers: beforeRetry.workers + 3, answers: beforeRetry.answers + 129, actions: beforeRetry.actions + 1 });
    const repeated = await (await post(oneFailure, retryId)).json() as SavedInspection;
    assert.equal(repeated.id, retryRecords[0].id);
    // Whole-row historical reads retain PostgreSQL microseconds; Drizzle's
    // initial Date response serializes milliseconds. Compare equivalent instants.
    const normalizeDates = (value: unknown) => JSON.parse(JSON.stringify(value,
      (key, field) => key.endsWith("At") && typeof field === "string" ? new Date(field).toISOString() : field));
    assert.deepEqual(normalizeDates(repeated.manpower), normalizeDates(retryRecords[0].manpower));
    const changed = structuredClone(oneFailure);
    changed[2].items.find(item => item.itemKey === "other.15")!.remark = "Changed after uncertain save";
    assert.equal((await post(changed, retryId)).status, 409, "reusing a saved ID for changed content must not create another inspection");
    const lostId = randomUUID();
    const beforeLost = await counts();
    await assert.rejects(post(oneFailure, lostId, { "x-drop-response": "1" }));
    const lostRetry = await post(oneFailure, lostId);
    assert.equal(lostRetry.status, 201);
    assert.equal((await lostRetry.json() as SavedInspection).result, "fail");
    assert.deepEqual(await counts(), { inspections: beforeLost.inspections + 1,
      workers: beforeLost.workers + 3, answers: beforeLost.answers + 129, actions: beforeLost.actions + 1 });
    assert.equal((await post(oneFailure, retryId, { "x-test-actor": "2" })).status, 201, "submission keys are scoped to the authenticated actor");
    // A corrective-action failure also rolls back the entire PPE submission.
    await pool.query("ALTER TABLE open_action_items ADD CONSTRAINT synthetic_reject CHECK (source_type <> 'inspection') NOT VALID");
    const beforeRollback = (await pool.query("SELECT count(*) FROM inspection_schedule")).rows[0].count;
    const rollbackId = randomUUID();
    assert.equal((await post(oneFailure, rollbackId)).status, 500);
    assert.equal((await pool.query("SELECT count(*) FROM inspection_schedule")).rows[0].count, beforeRollback);
    assert.equal((await pool.query("SELECT count(*) FROM ppe_inspection_submissions WHERE submission_id=$1", [rollbackId])).rows[0].count, "0");
    await pool.query("ALTER TABLE open_action_items DROP CONSTRAINT synthetic_reject");
    assert.equal((await post(oneFailure, rollbackId)).status, 201, "a rolled-back attempt can safely retry with its original key");
    assert.deepEqual(await historicalSnapshot(), before);
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    await applicationPool?.end();
    await pool?.end();
    if (started) execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
  }
});
