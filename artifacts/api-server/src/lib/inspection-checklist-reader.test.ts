import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { readPpeChecklist, readSiteChecklist } from "./inspection-checklist-reader";

// Entirely separate temporary local PostgreSQL instance. Never consumes an
// application connection string, touches public records or runs a migration.
test("original foreign-key reads retain all 3 people/129 answers in legacy and current schemas", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "hse-checklist-test-"));
  const data = path.join(directory, "data");
  let started = false;
  let pool: pg.Pool | undefined;
  try {
    execFileSync("initdb", ["-D", data, "-U", "checklist_test", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", data, "-l", path.join(directory, "server.log"), "-o", `-k ${directory} -p 55441 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
    started = true;
    pool = new pg.Pool({ host: directory, port: 55441, user: "checklist_test", database: "postgres" });
    const client = await pool.connect();
    try {
      for (const schema of ["legacy", "current"]) {
        await client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}`);
        await client.query(`
          CREATE TABLE inspection_schedule(id integer PRIMARY KEY,ref_no text);
          CREATE TABLE ppe_inspection_manpower(id integer PRIMARY KEY,inspection_id integer REFERENCES inspection_schedule(id),name text,nric text);
          CREATE TABLE ppe_inspection_items(id integer PRIMARY KEY,manpower_id integer REFERENCES ppe_inspection_manpower(id),item_key text,compliance text,remark text);
          CREATE TABLE site_inspection_items(id integer PRIMARY KEY,inspection_id integer REFERENCES inspection_schedule(id),item_key text,compliance text,remark text);
          CREATE TABLE site_inspection_findings(id integer PRIMARY KEY,inspection_id integer REFERENCES inspection_schedule(id),finding text,corrective_action text,status text);
          CREATE TABLE site_inspection_finding_photos(id integer PRIMARY KEY,finding_id integer REFERENCES site_inspection_findings(id),kind text,file_name text);
          INSERT INTO inspection_schedule VALUES (43,'SYNTHETIC-ONLY-43'),(44,'SYNTHETIC-ONLY-44');
          INSERT INTO ppe_inspection_manpower SELECT n,43,'Synthetic worker '||n,'TEST-ONLY-'||n FROM generate_series(1,3) n;
          INSERT INTO ppe_inspection_manpower VALUES (99,44,'Synthetic unrelated worker','TEST-ONLY-99');
          INSERT INTO ppe_inspection_items
            SELECT p*1000+i,p,'test.item.'||i,(ARRAY['yes','no','na'])[(i%3)+1],
              CASE WHEN i%2=0 THEN 'Original synthetic remark '||p||'-'||i ELSE NULL END
            FROM generate_series(1,3) p CROSS JOIN generate_series(1,43) i;
          INSERT INTO ppe_inspection_items VALUES(99999,99,'test.unrelated','no','Must not appear');
          INSERT INTO site_inspection_items VALUES (1,43,'site.test.1','yes',NULL),(2,43,'site.test.2','no','Saved site remark'),(3,44,'site.unrelated','na',NULL);
          INSERT INTO site_inspection_findings VALUES (1,43,'Saved site finding','Saved site correction','open'),(2,44,'Unrelated finding',NULL,'closed');
          INSERT INTO site_inspection_finding_photos VALUES (1,1,'finding','synthetic-finding.png'),(2,1,'corrective','synthetic-correction.png'),(3,2,'finding','unrelated.png');
        `);
        if (schema === "current") await client.query(`
          ALTER TABLE ppe_inspection_manpower ADD COLUMN position text, ADD COLUMN sort_order integer DEFAULT 0, ADD COLUMN created_at timestamptz DEFAULT '2026-09-21T00:00:00Z';
          UPDATE ppe_inspection_manpower SET position='Synthetic role',sort_order=4-id;
          ALTER TABLE ppe_inspection_items ADD COLUMN photo_file_name text, ADD COLUMN photo_mime_type text, ADD COLUMN updated_at timestamptz DEFAULT '2026-09-21T00:00:00Z';
          UPDATE ppe_inspection_items SET photo_file_name='synthetic-photo.png',photo_mime_type='image/png' WHERE id=1001;
          ALTER TABLE site_inspection_findings ADD COLUMN sort_order integer DEFAULT 0, ADD COLUMN action_party text;
          UPDATE site_inspection_findings SET action_party='Synthetic owner';
        `);
        const snapshot = async () => {
          const tables = ["inspection_schedule", "ppe_inspection_manpower", "ppe_inspection_items", "site_inspection_items", "site_inspection_findings", "site_inspection_finding_photos"];
          const rows = [];
          for (const table of tables) rows.push((await client.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY id`)).rows);
          return rows;
        };
        const before = await snapshot();
        await client.query("BEGIN READ ONLY");
        const people = await readPpeChecklist(client, 43);
        assert.equal(people.length, 3);
        assert.equal(people.reduce((total, person) => total + person.items.length, 0), 129);
        assert.deepEqual(people.map(person => person.id), schema === "current" ? [3, 2, 1] : [1, 2, 3]);
        for (const person of people) {
          assert.equal(person.inspectionId, 43);
          assert.equal(person.items.length, 43);
          for (const answer of person.items) {
            assert.equal(answer.manpowerId, person.id);
            const original = before[2].find(row => row.row.id === answer.id)!.row;
            assert.equal(answer.compliance, original.compliance);
            assert.equal(answer.remark, original.remark);
            assert.equal(answer.itemKey, original.item_key);
            assert.equal(answer.photoFileName, original.photo_file_name);
          }
        }
        assert.deepEqual(await readPpeChecklist(client, 999), []);
        assert.equal((await readPpeChecklist(client, 44))[0].items.length, 1);
        const site = await readSiteChecklist(client, 43);
        assert.equal(site.items.length, 2);
        assert.equal(site.findings.length, 1);
        assert.equal(site.findings[0].correctiveAction, "Saved site correction");
        assert.equal(site.findings[0].photos.length, 2);
        assert.deepEqual(site.findings[0].photos.map(photo => photo.kind), ["finding", "corrective"]);
        assert.deepEqual(await readSiteChecklist(client, 999), { items: [], findings: [] });
        await client.query("COMMIT");
        assert.deepEqual(await snapshot(), before, "GET retrieval must preserve every stored value and timestamp");
      }
    } finally { client.release(); }
  } finally {
    await pool?.end();
    if (started) execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
  }
});
