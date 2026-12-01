import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import express from "express";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
if (process.env.TOOLBOX_PHOTO_TEST_CHILD === "yes") {
  const { recoverToolboxPhotos } = await import("./toolbox-photos");
  await recoverToolboxPhotos();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.headers["x-test-role"]) req.user = {
      id: 1, role: req.headers["x-test-role"], status: "approved", moduleAccess: ["hse"],
      moduleViewOnly: req.headers["x-test-readonly"] ? ["hse"] : [],
    } as typeof req.user;
    next();
  });
  app.use("/api", (await import("../routes/hseToolbox")).default);
  const server = app.listen(0, "127.0.0.1", () => console.log(`PHOTO_TEST_PORT=${(server.address() as { port: number }).port}`));
} else test("real upload, recovery, authorization, concurrent limits and process/database restart persistence", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "toolbox-photo-test-"));
  const data = path.join(dir, "db");
  let child: ChildProcess | undefined;
  let database: pg.Pool | undefined;
  let started = false;
  const legacyName = `synthetic-recovery-${Date.now()}.png`;
  const legacyDir = path.resolve("uploads-toolbox");
  try {
    execFileSync("initdb", ["-D", data, "-U", "photo_test", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    const pgStart = () => execFileSync("pg_ctl", ["-D", data, "-l", path.join(dir, "pg.log"), "-o", `-k ${dir} -p 55449 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
    pgStart(); started = true;
    const url = new URL("postgresql://photo_test@localhost:55449/postgres");
    url.searchParams.set("host", dir);
    const connect = () => new pg.Pool({ connectionString: url.toString() });
    database = connect();
    await database.query(`CREATE TABLE hse_toolbox_meetings (
      id serial PRIMARY KEY, meeting_date date NOT NULL, meeting_time text, location text, sub_location text,
      title text, topics jsonb NOT NULL DEFAULT '[]', led_by text, wl_ws text, checklist jsonb NOT NULL DEFAULT '[]',
      other_topics text, ref_no text, attendance_token text NOT NULL UNIQUE, attendance_open boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE hse_toolbox_attendees (id serial PRIMARY KEY, meeting_id integer NOT NULL, name text NOT NULL,
      nric text NOT NULL, position text, company text, manpower_type text NOT NULL DEFAULT 'contract', registered_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE hse_toolbox_photos (id serial PRIMARY KEY, meeting_id integer NOT NULL REFERENCES hse_toolbox_meetings(id),
      file_name text NOT NULL, original_name text NOT NULL, mime_type text, file_size integer, created_at timestamptz NOT NULL DEFAULT now());
      INSERT INTO hse_toolbox_meetings(meeting_date,topics,attendance_token) VALUES ('2026-11-30','["Test"]','synthetic');
      INSERT INTO hse_toolbox_attendees(meeting_id,name,nric) VALUES(1,'Historical participant','TEST-ONLY');`);
    await database.query("INSERT INTO hse_toolbox_photos(meeting_id,file_name,original_name) VALUES(1,$1,'Historical photograph'),(1,'genuinely-missing.png','Missing photograph')", [legacyName]);
    const before = (await database.query("SELECT * FROM hse_toolbox_attendees")).rows;
    const migration = await readFile(new URL("../../../../lib/db/migrations/023_hse_toolbox_photo_files.sql", import.meta.url), "utf8");
    await database.query(migration); await database.query(migration);
    await mkdir(legacyDir, { recursive: true });
    await writeFile(path.join(legacyDir, legacyName), png);
    const startApi = async (production = false) => {
      child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url)], {
        env: { ...process.env, APP_DATABASE_URL: url.toString(), TOOLBOX_PHOTO_TEST_CHILD: "yes", NODE_ENV: production ? "production" : "development" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const port = await new Promise<string>((resolve, reject) => {
        let output = "";
        const timer = setTimeout(() => reject(new Error("Test API startup timeout: " + output)), 20000);
        child!.stdout!.on("data", b => { output += b; const match = /PHOTO_TEST_PORT=(\d+)/.exec(output); if (match) { clearTimeout(timer); resolve(match[1]); } });
        child!.stderr!.on("data", b => { output += b; });
        child!.once("exit", code => { clearTimeout(timer); reject(new Error(`Test API exited ${code}: ${output}`)); });
      });
      return `http://127.0.0.1:${port}/api/hse/toolbox`;
    };
    const stopApi = async () => { if (child) { const exited = new Promise(r => child!.once("exit", r)); child.kill(); await exited; child = undefined; } };
    let base = await startApi();
    const headers = { "x-test-role": "super_admin" };
    const photo = (id: number) => `${base}/photos/${id}/file`;
    const upload = (count: number, content = png, type = "image/png", h: Record<string,string> = headers) => {
      const form = new FormData();
      for (let i=0; i<count; i++) form.append("files", new Blob([content], { type }), `test-${i}.png`);
      return fetch(`${base}/1/photos`, { method: "POST", headers: h, body: form });
    };
    assert.equal((await fetch(photo(1))).status, 401);
    assert.equal((await upload(1, png, "image/png", {})).status, 401);
    assert.equal((await upload(1, png, "image/png", { "x-test-role": "user", "x-test-readonly": "yes" })).status, 403);
    assert.deepEqual(Buffer.from(await (await fetch(photo(1), { headers })).arrayBuffer()), png);
    assert.equal((await fetch(photo(2), { headers })).status, 404);
    const historical = (await database.query("SELECT * FROM hse_toolbox_photos ORDER BY id")).rows;
    assert.equal((await upload(1, Buffer.from("<html>fake photograph</html>"))).status, 400);
    assert.equal((await upload(1, png, "image/svg+xml")).status, 400);
    assert.equal((await upload(1, Buffer.alloc(10*1024*1024+1))).status, 400);
    assert.equal((await upload(4)).status, 400);
    assert.equal((await fetch(`${base}/999/photos`, { method: "POST", headers, body: new FormData() })).status, 404);
    assert.equal((await fetch(`${base}/1/photos`, { method: "POST", headers, body: new FormData() })).status, 400);
    await database.query(`CREATE FUNCTION reject_test_photo() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic storage failure'; END $$;
      CREATE TRIGGER reject_test_photo BEFORE INSERT ON hse_toolbox_photo_files FOR EACH ROW EXECUTE FUNCTION reject_test_photo()`);
    assert.equal((await upload(1)).status, 500);
    assert.equal((await database.query("SELECT count(*) FROM hse_toolbox_photos")).rows[0].count, "2", "storage failure rolls metadata back");
    await database.query("DROP TRIGGER reject_test_photo ON hse_toolbox_photo_files");
    const response = await upload(1);
    assert.equal(response.status, 201, await response.clone().text());
    const uploaded = await response.json() as { id: number }[];
    const read = await fetch(photo(uploaded[0].id), { headers });
    assert.equal(read.headers.get("cache-control"), "private, no-store");
    assert.equal(read.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await read.arrayBuffer()), png);
    assert.equal((await upload(1)).status, 400);
    assert.equal((await fetch(`${base}/1`, { method: "PATCH", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ title: "Saved meeting" }) })).status, 200);
    for (let i=0;i<2;i++) assert.equal((await (await fetch(base, { headers })).json() as any[])[0].photos.length, 3);
    await stopApi();
    await rm(path.join(legacyDir, legacyName)); // Only the synthetic test file: prove recovery survives loss of local disk.
    await database.end();
    execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "pipe" });
    pgStart(); database = connect();
    base = await startApi(true);
    for (const id of [1, uploaded[0].id]) assert.deepEqual(Buffer.from(await (await fetch(photo(id), { headers })).arrayBuffer()), png);
    assert.deepEqual((await database.query("SELECT * FROM hse_toolbox_attendees")).rows, before);
    assert.deepEqual((await database.query("SELECT * FROM hse_toolbox_photos WHERE id IN (1,2) ORDER BY id")).rows, historical);
    assert.equal((await fetch(photo(uploaded[0].id))).status, 401, "logout blocks access");
    assert.equal((await fetch(photo(uploaded[0].id), { headers })).status, 200, "new session can retrieve");
    assert.equal((await fetch(`${base}/photos/${uploaded[0].id}`, { method: "DELETE", headers: { "x-test-role": "user", "x-test-readonly": "yes" } })).status, 403);
    assert.equal((await fetch(`${base}/photos/${uploaded[0].id}`, { method: "DELETE", headers })).status, 200);
    assert.equal((await fetch(photo(uploaded[0].id), { headers })).status, 404);
    const concurrent = await Promise.all([upload(1), upload(1)]);
    assert.deepEqual(concurrent.map(r=>r.status).sort(), [201,400]);
    // A separate meeting exercises an entire three-photo batch.
    await database.query("INSERT INTO hse_toolbox_meetings(meeting_date,topics,attendance_token) VALUES ('2026-11-30','[\"Three photos\"]','three')");
    const form = new FormData(); for (let i=0;i<3;i++) form.append("files", new Blob([png], { type: "image/png" }), `${i}.png`);
    const batch = await fetch(`${base}/2/photos`, { method: "POST", headers, body: form });
    assert.equal(batch.status, 201);
    for (const row of await batch.json() as {id:number}[]) assert.deepEqual(Buffer.from(await (await fetch(photo(row.id),{headers})).arrayBuffer()),png);
    await stopApi();
  } finally {
    if (child) { const exited = new Promise(r=>child!.once("exit",r)); child.kill(); await exited; }
    await database?.end();
    await rm(path.join(legacyDir,legacyName),{force:true});
    if (started) execFileSync("pg_ctl", ["-D",data,"-m","immediate","-w","stop"],{stdio:"pipe"});
    await rm(dir,{recursive:true,force:true});
  }
});
