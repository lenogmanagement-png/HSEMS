import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import pg from "pg";
import { applyStartupMigrations, startupMigrations } from "./startup-migrations";
import { ReleaseLetterService, type ReleaseActor } from "./release-letter-service";
import { fixtures } from "./release-letter.fixtures";

const administrator: ReleaseActor = { id: 1, firstName: "Admin", lastName: "Account",role: "hse_super_admin",status: "approved",companyType: "lenog",department: "Operation",moduleAccess: ["hse"],moduleViewOnly: [] };
const employee: ReleaseActor = { ...administrator,id: 2,firstName: "Actual",lastName: "Approver",role: "user" };

test("startup migrations preserve existing rows, repeat concurrently, and session linking enforces authorization",async () => {
  const url=process.env.APP_DATABASE_URL;
  assert.ok(url && ["127.0.0.1","localhost"].includes(new URL(url).hostname),"Use an isolated local test database");
  const schema=`link_test_${randomBytes(8).toString("hex")}`;
  const admin=new pg.Pool({ connectionString: url });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({ connectionString: url,options: `-c search_path=${schema},pg_catalog` });
  try {
    await pool.query("CREATE TABLE users(id integer PRIMARY KEY,first_name text,last_name text,status text)");
    await pool.query("INSERT INTO users VALUES(1,'Admin','Account','approved'),(2,'Actual','Approver','approved'),(3,'Actual','Approver','approved')");
    await pool.query("CREATE TABLE sso_identities(user_id integer PRIMARY KEY REFERENCES users(id))");
    await pool.query("INSERT INTO sso_identities VALUES(1),(2)");
    await pool.query("CREATE TABLE hse_manpower(id integer PRIMARY KEY)");
    await pool.query("CREATE TABLE inspection_schedule(id integer PRIMARY KEY)");
    await pool.query("CREATE TABLE incident_register(id integer PRIMARY KEY)");
    await pool.query("CREATE TABLE ppe_inspection_items(id integer PRIMARY KEY,compliance text)");
    await pool.query("INSERT INTO ppe_inspection_items VALUES(1,'yes')");
    for(const name of ["001_release_letters","002_release_letter_details","003_release_letter_approvers","004_release_letter_soft_delete"])
      await pool.query(await fs.readFile(new URL(`../../../../lib/db/migrations/${name}.sql`,import.meta.url),"utf8"));
    const service=new ReleaseLetterService(pool,fixtures);
    const document={ runningNumber: "TEST-LINK-001",approverRecordId: 1,letterDate: "2026-11-05",effectiveDate: "2026-11-05",effectivePeriodDays: 1,manpower: [{ sourceId: null,fullName: "Synthetic",icNumber: "TEST-ONLY",position: "Worker" }] };
    const letter=await service.save(employee,document);
    const snapshots=async () => (await pool.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM hse_release_letters l) AS letters,
      (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM hse_release_letter_audit a) AS audit,
      (SELECT jsonb_agg(to_jsonb(u) ORDER BY id) FROM users u) AS users,
      (SELECT jsonb_agg(to_jsonb(c) ORDER BY series) FROM hse_release_letter_counters c) AS counters`)).rows;
    const before=await snapshots();
    await Promise.all([applyStartupMigrations(pool),applyStartupMigrations(pool)]);
    await applyStartupMigrations(pool);
    assert.deepEqual(await snapshots(),before);
    assert.deepEqual((await pool.query("SELECT * FROM ppe_inspection_items")).rows,[{ id: 1,compliance: "yes",evaluation_version: null }]);
    assert.equal((await pool.query("SELECT count(*) FROM hse_application_migrations")).rows[0].count,String(startupMigrations.length));
    const initial=(await service.manageApprovers(administrator))[0];
    await assert.rejects(service.updateApprover(administrator,1,{ name: initial.name,position: initial.position,active: true,version: initial.version,userId: 2 }),/Unrecognized key/);
    await assert.rejects(service.linkAccount(employee,1,{ action: "self",version: 1,expectedUserId: 2 }),{ status: 403 });
    await assert.rejects(service.inviteAccount(employee,1,{ version: 1 }),{ status: 403 });
    await assert.rejects(service.linkAccount(administrator,1,{ action: "self",version: 1,expectedUserId: 2 }),/account changed/);
    let rows=await service.linkAccount(administrator,1,{ action: "self",version: 1,expectedUserId: 1 });
    assert.equal(rows[0].userId,1);
    await assert.rejects(service.linkAccount(administrator,2,{ action: "self",version: 1,expectedUserId: 1 }),/another active approver/);
    await assert.rejects(service.updateApprover(administrator,2,{ name: rows[1].name,position: rows[1].position,active: true,version: 1,userId: 1 }));
    rows=await service.linkAccount(administrator,1,{ action: "unlink",version: rows[0].version });
    const expired=await service.inviteAccount(administrator,1,{ version: rows[0].version });
    await pool.query("UPDATE hse_release_letter_account_links SET expires_at=now()-interval '1 minute'");
    await assert.rejects(service.accountInvitation(employee,expired.token,true),/expired/);
    const stale=await service.inviteAccount(administrator,1,{ version: rows[0].version });
    await service.updateApprover(administrator,1,{ name: rows[0].name,position: rows[0].position,active: true,version: rows[0].version });
    await assert.rejects(service.accountInvitation(employee,stale.token,true),/expired/);
    rows=await service.manageApprovers(administrator);
    const { token }=await service.inviteAccount(administrator,1,{ version: rows[0].version });
    await assert.rejects(service.accountInvitation(employee,"0".repeat(64)),/expired/);
    await assert.rejects(service.accountInvitation({ ...employee,id: 3 },token,true),/LOS SSO/);
    const claim=await service.accountInvitation(employee,token,true);
    assert.equal(claim.userId,2);
    await assert.rejects(service.accountInvitation(administrator,token,true),/another account/);
    assert.equal((await service.manageApprovers(administrator))[0].userId,null,"claim does not change mapping");
    const request=(await service.manageApprovers(administrator))[0].pendingClaims[0];
    await assert.rejects(service.linkAccount(employee,1,{ action: "confirm",version: rows[0].version,requestId: request.requestId }),{ status: 403 });
    rows=await service.linkAccount(administrator,1,{ action: "confirm",version: rows[0].version,requestId: request.requestId });
    assert.equal(rows[0].userId,2);
    assert.equal(rows[0].linkedAccount.name,"Actual Approver");
    await assert.rejects(service.linkAccount(administrator,1,{ action: "confirm",version: rows[0].version,requestId: request.requestId }),/expired/);
    await assert.rejects(service.accountInvitation(employee,token,true),/expired/);
    assert.deepEqual(await snapshots(),before,"mapping does not touch letters, history, counters or users");
    assert.equal((await pool.query("SELECT count(*) FROM hse_release_letter_account_link_audit")).rows[0].count,"3");
    const pending=await service.transition(employee,letter.id,"submit",letter.version);
    const own=await service.detail(employee,pending.id);
    assert.equal(own.approval.allowed,true);
    assert.equal(own.approval.reason,null);
    assert.equal((await service.detail(administrator,pending.id)).approval.allowed,false);
    await pool.query("UPDATE hse_application_migrations SET sha256='tampered' WHERE name='005_ppe_evaluation_version'");
    await assert.rejects(applyStartupMigrations(pool),/checksum mismatch/);
  } finally { await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end(); }
});

test("startup migrations roll back completely on incompatible existing schema",async () => {
  const url=process.env.APP_DATABASE_URL; assert.ok(url && new URL(url).hostname==='127.0.0.1');
  const schema=`migration_rollback_${randomBytes(8).toString('hex')}`;
  const admin=new pg.Pool({connectionString:url});await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString:url,options:`-c search_path=${schema},pg_catalog`});
  try {
    await pool.query('CREATE TABLE ppe_inspection_items(id integer PRIMARY KEY,evaluation_version text)');
    await pool.query('CREATE TABLE inspection_schedule(id integer PRIMARY KEY)');
    await pool.query('CREATE TABLE incident_register(id integer PRIMARY KEY)');
    await pool.query('CREATE TABLE users(id integer PRIMARY KEY)');
    await pool.query('CREATE TABLE hse_release_letters(id integer PRIMARY KEY)');
    await pool.query('CREATE TABLE hse_release_letter_approvers(id integer PRIMARY KEY)');
    await pool.query("INSERT INTO ppe_inspection_items VALUES(1,'keep')");
    await assert.rejects(applyStartupMigrations(pool),/Incompatible/);
    assert.equal((await pool.query("SELECT to_regclass('hse_application_migrations') IS NULL AS absent")).rows[0].absent,true);
    assert.equal((await pool.query("SELECT to_regclass('ppe_inspection_submissions') IS NULL AS absent")).rows[0].absent,true);
    assert.deepEqual((await pool.query('SELECT * FROM ppe_inspection_items')).rows,[{id:1,evaluation_version:'keep'}]);
  }finally{await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();}
});
