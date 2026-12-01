import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { chromium } from "playwright-core";
import * as XLSX from "xlsx";
import PizZip from "pizzip";
import type { HseMatrixData } from "@workspace/db/hse-matrix";

test(
  "Phase 1 HSE matrix: isolated database, permissions, persistence, Excel and browser",
  { timeout: 240000 },
  async (t) => {
    const root = path.resolve(import.meta.dirname, "../../../..");
    const dir = mkdtempSync(path.join(tmpdir(), "hse-matrix-"));
    const pgData = path.join(dir, "postgres");
    let started = false,
      pool: pg.Pool | undefined,
      runtimePool: pg.Pool | undefined;
    let server: ReturnType<import("express").Express["listen"]> | undefined;
    let vite: ChildProcess | undefined,
      browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      execFileSync(
        "initdb",
        ["-D", pgData, "-U", "matrix_test", "--auth=trust", "--no-locale"],
        { stdio: "pipe" },
      );
      execFileSync(
        "pg_ctl",
        [
          "-D",
          pgData,
          "-l",
          path.join(dir, "postgres.log"),
          "-o",
          `-k ${dir} -p 55479 -c listen_addresses=''`,
          "-w",
          "start",
        ],
        { stdio: "pipe" },
      );
      started = true;
      const url = new URL("postgresql://matrix_test@127.0.0.1:55479/postgres");
      url.searchParams.set("host", dir);
      process.env.APP_DATABASE_URL = url.href;
      process.env.DATABASE_URL = url.href;
      process.env.PREVIEW_OPEN_ACCESS = "false";
      execFileSync(
        "pnpm",
        ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"],
        { cwd: root, env: process.env, stdio: "pipe" },
      );
      pool = new pg.Pool({ connectionString: url.href });
      // Prove the migration creates the four tables from scratch, exclusively in this disposable cluster.
      await pool.query(
        "DROP TABLE hse_matrix_requirements,hse_matrix_positions,hse_matrix_training_types,hse_matrix_job_categories",
      );
      const migration = readFileSync(
        path.join(root, "lib/db/migrations/020_hse_matrix_phase1.sql"),
        "utf8",
      );
      await pool.query(migration);
      await pool.query(migration);
      const frequencyMigration = readFileSync(
        path.join(
          root,
          "lib/db/migrations/021_hse_matrix_frequency_validation.sql",
        ),
        "utf8",
      );
      await pool.query(frequencyMigration);
      await pool.query(frequencyMigration);
      await pool.query(
        readFileSync(
          path.join(root, "lib/db/migrations/011_hse_training.sql"),
          "utf8",
        ),
      );
      await pool.query(`INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,department,status,role,module_access,module_view_only) VALUES
  (1,'Synthetic','Admin','matrix-admin@example.test','!SSO','','lenog','Operation','approved','hse_super_admin','{hse}','{}'),
  (2,'Synthetic','Reader','matrix-reader@example.test','!SSO','','lenog','Operation','approved','user','{hse}','{hse}'),
  (3,'Synthetic','Editor','matrix-editor@example.test','!SSO','','lenog','Operation','approved','user','{hse}','{}'),
  (4,'Synthetic','Denied','matrix-denied@example.test','!SSO','','lenog','Finance','approved','user','{}','{}'),
  (5,'Synthetic','Pending','matrix-pending@example.test','!SSO','','lenog','Operation','pending','super_admin','{hse}','{}');
  INSERT INTO sessions(token,user_id,expires_at) SELECT 'matrix-test-'||id,id,now()+interval '1 hour' FROM users;
  INSERT INTO hse_training_sessions(title,category,training_date,venue,created_by,updated_by) VALUES ('Synthetic existing register','HSE Awareness','2026-01-01','Synthetic room',1,1);`);
      const protectedTables = [
        "hse_training_sessions",
        "hse_training_attendance",
        "hse_manpower_database",
      ];
      const snapshots = await Promise.all(
        protectedTables.map((table) =>
          pool!.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY id`),
        ),
      );
      const app = (await import("../app")).default;
      runtimePool = (await import("@workspace/db")).pool;
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const request = (
        suffix = "",
        method = "GET",
        body?: unknown,
        user: number | null = 1,
      ) =>
        fetch(`${origin}/api/hse/training/matrix${suffix}`, {
          method,
          headers: {
            "content-type": "application/json",
            ...(user ? { cookie: `session=matrix-test-${user}` } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      const get = async () => {
        const r = await request();
        assert.equal(r.status, 200, await r.clone().text());
        return (await r.json()) as HseMatrixData;
      };
      const create = async (kind: string, data: unknown) => {
        const r = await request(`/${kind}`, "POST", data);
        assert.equal(r.status, 201, await r.clone().text());
        return ((await r.json()) as { id: string }).id;
      };
      let categoryId = "",
        positionId = "",
        trainingId = "";
      await t.test(
        "blank migration; admin-only writes, authenticated HSE reads and export",
        async () => {
          const blank = await get();
          assert.equal(blank.categories.length, 0);
          assert.equal(blank.positions.length, 0);
          assert.equal(blank.trainingTypes.length, 0);
          assert.equal(blank.requirements.length, 0);
          for (const user of [null, 4, 5])
            for (const suffix of ["", "/export.xlsx"])
              assert.equal(
                (await request(suffix, "GET", undefined, user)).status,
                user === null ? 401 : 403,
              );
          for (const user of [2, 3]) {
            assert.equal(
              (await request("", "GET", undefined, user)).status,
              200,
            );
            assert.equal(
              (await request("/export.xlsx", "GET", undefined, user)).status,
              200,
            );
            assert.equal(
              (
                await request(
                  "/categories",
                  "POST",
                  { name: "Denied write" },
                  user,
                )
              ).status,
              403,
            );
            assert.equal(
              (await request("/requirements", "PUT", {}, user)).status,
              403,
            );
          }
        },
      );
      await t.test(
        "create, duplicate protection, edit conflicts, frequencies and validation",
        async () => {
          categoryId = await create("categories", {
            name: "Synthetic Operations",
          });
          assert.equal(
            (
              await request("/categories", "POST", {
                name: " synthetic operations ",
              })
            ).status,
            409,
          );
          positionId = await create("positions", {
            name: "Synthetic Technician",
            categoryId,
          });
          assert.equal(
            (
              await request("/positions", "POST", {
                name: "SYNTHETIC TECHNICIAN",
                categoryId,
              })
            ).status,
            409,
          );
          const other = await create("categories", { name: "Synthetic Other" });
          await create("positions", {
            name: "Synthetic Technician",
            categoryId: other,
          });
          const input = {
            name: "Synthetic Height Safety",
            category: "Safety",
            frequencyValue: 2,
            frequencyUnit: "years",
            remarks: "Synthetic verification only",
          };
          trainingId = await create("training-types", input);
          assert.equal(
            (
              await request("/training-types", "POST", {
                ...input,
                name: " synthetic height safety ",
              })
            ).status,
            409,
          );
          for (const patch of [
            { frequencyValue: 0 },
            { frequencyValue: -3 },
            { frequencyValue: null },
            { frequencyUnit: null },
            { frequencyUnit: "no_expiry" },
          ])
            assert.equal(
              (
                await request("/training-types", "POST", {
                  ...input,
                  ...patch,
                  name: "Invalid synthetic",
                })
              ).status,
              400,
            );
          await assert.rejects(
            pool!.query(
              "INSERT INTO hse_matrix_training_types(name,frequency_value,frequency_unit,created_by,updated_by) VALUES('Invalid synthetic frequency',3,NULL,1,1)",
            ),
            { code: "23514" },
          );
          const blank = await create("training-types", {
            ...input,
            name: "Synthetic unset",
            frequencyUnit: null,
            frequencyValue: null,
          });
          assert.equal(
            (await get()).trainingTypes.find((t) => t.id === blank)
              ?.frequencyUnit,
            null,
          );
          for (const [unit, value] of [
            ["months", 3],
            ["years", 1],
            ["months", 2.5],
            ["no_expiry", null],
            [null, null],
          ] as const) {
            const record = (await get()).trainingTypes.find(
              (t) => t.id === trainingId,
            )!;
            const r = await request(`/training-types/${trainingId}`, "PATCH", {
              version: record.version,
              data: { ...input, frequencyUnit: unit, frequencyValue: value },
            });
            assert.equal(r.status, 200, await r.clone().text());
            const saved = (await get()).trainingTypes.find(
              (t) => t.id === trainingId,
            )!;
            assert.equal(saved.frequencyUnit, unit);
            assert.equal(saved.frequencyValue, value);
            assert.equal(
              (
                await request(`/training-types/${trainingId}`, "PATCH", {
                  version: record.version,
                  data: input,
                })
              ).status,
              409,
            );
          }
          const training = (await get()).trainingTypes.find(
            (t) => t.id === trainingId,
          )!;
          assert.equal(
            (
              await request(`/training-types/${trainingId}`, "PATCH", {
                version: training.version,
                data: input,
              })
            ).status,
            200,
          );
          const c = (await get()).categories.find((c) => c.id === categoryId)!;
          assert.equal(
            (
              await request(`/categories/${c.id}`, "PATCH", {
                version: c.version,
                data: { name: "Synthetic Operations Edited" },
              })
            ).status,
            200,
          );
          const p = (await get()).positions.find((p) => p.id === positionId)!;
          assert.equal(
            (
              await request(`/positions/${p.id}`, "PATCH", {
                version: p.version,
                data: { name: "Synthetic Technician Edited", categoryId },
              })
            ).status,
            200,
          );
        },
      );
      await t.test(
        "toggle persistence, concurrency checks and unused-only confirmed archival",
        async () => {
          const cell = {
            positionId,
            trainingTypeId: trainingId,
            required: true,
            expectedRequired: false,
          };
          assert.equal(
            (await request("/requirements", "PUT", cell)).status,
            200,
          );
          assert.equal((await get()).requirements.length, 1);
          assert.equal(
            (await request("/requirements", "PUT", cell)).status,
            409,
          );
          for (const [kind, record] of [
            [
              "categories",
              (await get()).categories.find((c) => c.id === categoryId)!,
            ],
            [
              "positions",
              (await get()).positions.find((p) => p.id === positionId)!,
            ],
            [
              "training-types",
              (await get()).trainingTypes.find((t) => t.id === trainingId)!,
            ],
          ] as const) {
            assert.equal(
              (
                await request(`/${kind}/${record.id}/archive`, "POST", {
                  version: record.version,
                  confirmation: "wrong",
                })
              ).status,
              400,
            );
            assert.equal(
              (
                await request(`/${kind}/${record.id}/archive`, "POST", {
                  version: record.version,
                  confirmation: record.name,
                })
              ).status,
              409,
            );
          }
          assert.equal(
            (
              await request("/requirements", "PUT", {
                ...cell,
                required: false,
                expectedRequired: true,
              })
            ).status,
            200,
          );
          assert.equal((await get()).requirements.length, 0);
          const id = await create("training-types", {
            name: "Synthetic archive me",
            frequencyValue: null,
            frequencyUnit: "no_expiry",
          });
          assert.equal(
            (
              await request(`/training-types/${id}/archive`, "POST", {
                version: 1,
                confirmation: "Synthetic archive me",
              })
            ).status,
            200,
          );
          assert.ok(!(await get()).trainingTypes.some((t) => t.id === id));
          assert.equal(
            (
              await pool!.query(
                "SELECT count(*) FROM hse_matrix_training_types WHERE id=$1 AND archived_at IS NOT NULL",
                [id],
              )
            ).rows[0].count,
            "1",
          );
          assert.equal(
            (
              await request("/requirements", "PUT", {
                ...cell,
                trainingTypeId: id,
              })
            ).status,
            409,
          );
          assert.equal(
            (await request("/requirements", "PUT", cell)).status,
            200,
          );
        },
      );
      await t.test(
        "unused positions and categories archive without deleting history",
        async () => {
          const c = await create("categories", {
            name: "Synthetic archive category",
          });
          const p = await create("positions", {
            name: "Synthetic archive position",
            categoryId: c,
          });
          assert.equal(
            (
              await request(`/positions/${p}/archive`, "POST", {
                version: 1,
                confirmation: "Synthetic archive position",
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await request(`/categories/${c}/archive`, "POST", {
                version: 1,
                confirmation: "Synthetic archive category",
              })
            ).status,
            200,
          );
          const data = await get();
          assert.ok(!data.categories.some((row) => row.id === c));
          assert.ok(!data.positions.some((row) => row.id === p));
          assert.equal(
            (
              await pool!.query(
                "SELECT count(*) FROM hse_matrix_positions WHERE id=$1 AND archived_at IS NOT NULL",
                [p],
              )
            ).rows[0].count,
            "1",
          );
        },
      );
      await t.test(
        "readable Excel matrix contains grouped positions, frequency and X",
        async () => {
          const r = await request("/export.xlsx");
          assert.equal(r.status, 200);
          assert.match(r.headers.get("content-type")!, /spreadsheetml/);
          const bytes = Buffer.from(await r.arrayBuffer());
          const book = XLSX.read(bytes);
          const zip = new PizZip(bytes);
          assert.match(
            zip.file("xl/worksheets/sheet1.xml")!.asText(),
            /state="frozen"/,
          );
          assert.match(zip.file("xl/styles.xml")!.asText(), /wrapText="1"/);
          const rows = XLSX.utils.sheet_to_json<string[]>(
            book.Sheets["HSE Matrix"],
            { header: 1 },
          );
          assert.equal(rows[1][0], "Job Category");
          assert.equal(rows[1][1], "Position");
          const column = rows[1].indexOf("Synthetic Height Safety");
          assert.ok(column >= 2);
          assert.equal(rows[2][column], "2 Years");
          assert.equal(
            rows.find((r) => r[1] === "Synthetic Technician Edited")?.[column],
            "X",
          );
        },
      );
      await t.test(
        "browser: setup, editing, grouped headers, zoom, sticky scrolling, downloads, themes and navigation",
        async () => {
          vite = spawn("pnpm", ["--filter", "@workspace/data-app", "dev"], {
            cwd: root,
            env: {
              ...process.env,
              PORT: "24479",
              BASE_PATH: "/",
              API_PROXY_TARGET: origin,
              NODE_ENV: "test",
            },
            stdio: "pipe",
          });
          let logs = "";
          vite.stdout!.on("data", (d) => (logs += d));
          vite.stderr!.on("data", (d) => (logs += d));
          const ui = "http://127.0.0.1:24479";
          for (let i = 0; ; i++) {
            try {
              if ((await fetch(ui)).ok) break;
            } catch {}
            if (i > 150) throw new Error(logs);
            await new Promise((r) => setTimeout(r, 100));
          }
          browser = await chromium.launch({
            executablePath:
              process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
              "/repl/tools/bin/chromium",
            headless: true,
            args: ["--no-sandbox"],
          });
          const context = await browser.newContext({
            viewport: { width: 1440, height: 1000 },
          });
          await context.addCookies([
            { name: "session", value: "matrix-test-1", url: ui },
          ]);
          await context.route("https://fonts.googleapis.com/**", (route) =>
            route.abort(),
          );
          const page = await context.newPage();
          const errors: string[] = [];
          page.on("pageerror", (e) => errors.push(e.message));
          await page.goto(`${ui}/hse/training/matrix`, {
            waitUntil: "domcontentloaded",
          });
          await page
            .getByRole("heading", { name: "HSE Matrix", exact: true })
            .waitFor();
          assert.deepEqual(
            await page
              .getByRole("navigation", { name: "HSE Training sections" })
              .getByRole("link")
              .allTextContents(),
            [
              "Overview",
              "Training Register",
              "Training Planner",
              "Attendance & Records",
              "HSE Matrix",
              "Training Analytics",
            ],
          );
          await page
            .getByRole("button", { name: "HSE Training", exact: true })
            .click();
          assert.ok(
            (await page.locator('a[href="/hse/training/matrix"]').count()) >= 2,
          );
          await page
            .getByRole("button", { name: "Add Job Category", exact: true })
            .click();
          await page
            .getByLabel("Job Category Name", { exact: true })
            .fill("Browser Synthetic Category");
          await page.getByRole("button", { name: "Save", exact: true }).click();
          await page.getByRole("dialog").waitFor({ state: "hidden" });
          await page
            .getByRole("button", { name: "Add Position", exact: true })
            .click();
          await page
            .getByLabel("Job Category", { exact: true })
            .selectOption({ label: "Browser Synthetic Category" });
          await page
            .getByLabel("Position Name", { exact: true })
            .fill("Browser Synthetic Position");
          await page.getByRole("button", { name: "Save", exact: true }).click();
          await page.getByRole("dialog").waitFor({ state: "hidden" });
          await page
            .getByRole("button", { name: "Manage Training Types", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Add Training Type", exact: true })
            .click();
          await page
            .getByLabel("Training Name", { exact: true })
            .fill("Browser Synthetic Course");
          await page.getByLabel("Frequency Unit").selectOption("months");
          await page.getByLabel("Frequency Value").fill("6");
          await page
            .getByLabel("Remarks", { exact: true })
            .fill("Browser synthetic remarks");
          await page.getByRole("button", { name: "Save", exact: true }).click();
          await page
            .getByRole("button", { name: "Edit Browser Synthetic Course" })
            .waitFor();
          await page.keyboard.press("Escape");
          const checkbox = page.getByRole("checkbox", {
            name: "Browser Synthetic Position — Browser Synthetic Course",
            exact: true,
          });
          await checkbox.waitFor();
          await checkbox.click();
          await page.waitForFunction(
            `document.querySelector('[aria-label="Browser Synthetic Position — Browser Synthetic Course"]')?.getAttribute('aria-checked')==='true'`,
          );
          await page.reload({ waitUntil: "domcontentloaded" });
          await checkbox.waitFor();
          assert.equal(await checkbox.getAttribute("aria-checked"), "true");
          for (const [section, name, entity] of [
            ["Manage Positions", "Browser Synthetic Position", "position"],
            ["Manage Job Categories", "Browser Synthetic Category", "category"],
          ]) {
            await page
              .getByRole("button", { name: section, exact: true })
              .click();
            const managerDialog = page.getByRole("dialog", {
              name: section,
              exact: true,
            });
            await managerDialog
              .getByRole("button", { name: `Archive ${name}`, exact: true })
              .click();
            const dialog = page.getByRole("dialog", {
              name: `Archive ${name}?`,
              exact: true,
            });
            await dialog.waitFor();
            assert.equal(await dialog.locator("input").count(), 0);
            await dialog
              .getByText(`Are you sure you want to archive this ${entity}?`, {
                exact: true,
              })
              .waitFor();
            const submit = dialog.getByRole("button", {
              name: "Archive",
              exact: true,
            });
            assert.ok(await submit.isEnabled());
            const response = page.waitForResponse(
              (r) =>
                r.url().endsWith("/archive") && r.request().method() === "POST",
            );
            await submit.click();
            assert.equal((await response).status(), 409);
            await dialog.getByRole("alert").waitFor();
            assert.match(
              await dialog.getByRole("alert").innerText(),
              /in use.*requirements.*positions/i,
            );
            await dialog
              .getByRole("button", { name: "Cancel", exact: true })
              .click();
            await dialog.waitFor({ state: "hidden" });
            await managerDialog
              .getByRole("button", { name: "Close", exact: true })
              .click();
            await managerDialog.waitFor({ state: "hidden" });
          }
          await page
            .getByRole("button", { name: "Manage Training Types", exact: true })
            .click();
          await page
            .getByRole("button", {
              name: "Archive Browser Synthetic Course",
              exact: true,
            })
            .click();
          const archiveDialog = page.getByRole("dialog", {
            name: "Archive Browser Synthetic Course?",
            exact: true,
          });
          await archiveDialog.waitFor();
          assert.equal(await archiveDialog.locator("input").count(), 0);
          await archiveDialog
            .getByText("Are you sure you want to archive this training type?", {
              exact: true,
            })
            .waitFor();
          const confirmArchive = archiveDialog.getByRole("button", {
            name: "Archive",
            exact: true,
          });
          assert.equal(await confirmArchive.isEnabled(), true);
          const blockedArchive = page.waitForResponse(
            (response) =>
              response.url().endsWith("/archive") &&
              response.request().method() === "POST",
          );
          await confirmArchive.click();
          assert.equal((await blockedArchive).status(), 409);
          await archiveDialog.getByRole("alert").waitFor();
          await archiveDialog
            .getByRole("button", { name: "Cancel", exact: true })
            .click();
          await archiveDialog.waitFor({ state: "hidden" });
          const trainingManager = page.getByRole("dialog", {
            name: "Manage Training Types",
            exact: true,
          });
          await trainingManager
            .getByRole("button", { name: "Close", exact: true })
            .click();
          await trainingManager.waitFor({ state: "hidden" });
          await checkbox.click();
          await page.waitForFunction(
            `document.querySelector('[aria-label="Browser Synthetic Position — Browser Synthetic Course"]')?.getAttribute('aria-checked')==='false'`,
          );
          await page
            .getByRole("button", { name: "Manage Training Types", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Edit Browser Synthetic Course" })
            .click();
          assert.equal(
            await page.getByLabel("Frequency Value").inputValue(),
            "6",
          );
          await page.getByLabel("Frequency Unit").selectOption("no_expiry");
          const frequencySaved = page.waitForResponse(
            (response) =>
              response.request().method() === "PATCH" &&
              response
                .url()
                .includes("/api/hse/training/matrix/training-types/"),
          );
          await page.getByRole("button", { name: "Save", exact: true }).click();
          assert.ok((await frequencySaved).ok());
          await page.reload({ waitUntil: "domcontentloaded" });
          const scroll = page.getByTestId("matrix-scroll");
          const editedCourse = scroll.getByRole("columnheader", {
            name: "Browser Synthetic Course",
            exact: true,
          });
          await editedCourse.waitFor();
          const courseNames = await scroll
            .locator("thead tr:nth-child(2) th")
            .allTextContents();
          await scroll
            .locator("thead tr:nth-child(3) th")
            .nth(courseNames.indexOf("Browser Synthetic Course"))
            .getByText("No Expiry", { exact: true })
            .waitFor();
          const external =
            "External Competencies and/or Accreditation by Malaysian Authority";
          const groupFixtures = [
            external,
            "Induction",
            "induction",
            "Industrial Hygiene",
            "Emergency Response",
          ];
          // Exercise both scroll axes even at minimum zoom.
          for (let i = 0; i < 16; i++)
            await create("training-types", {
              name: `Synthetic Column ${String(i).padStart(2, "0")}`,
              category: groupFixtures[i] || "",
              frequencyUnit: i < 3 ? "years" : null,
              frequencyValue: i < 3 ? i + 1 : null,
            });
          for (let i = 0; i < 32; i++)
            await create("positions", {
              name: `Synthetic Row ${i}`,
              categoryId,
            });
          await page.reload({ waitUntil: "domcontentloaded" });
          await page
            .getByRole("columnheader")
            .filter({ hasText: "Synthetic Column 15" })
            .waitFor();
          const headerRows = scroll.locator("thead tr");
          const groupHeaders = headerRows.first().locator("th");
          const groupLabels = await groupHeaders.allTextContents();
          assert.deepEqual(groupLabels.slice(0, 5), [
            "Category",
            "Position",
            external,
            "Induction",
            "Industrial Hygiene",
          ]);
          assert.equal(await groupHeaders.nth(3).getAttribute("colspan"), "2");
          assert.ok(groupLabels.includes("Emergency Response"));
          assert.ok(groupLabels.includes("Uncategorized"));
          assert.deepEqual(
            (
              await headerRows
                .nth(1)
                .getByRole("columnheader")
                .allTextContents()
            ).slice(0, 3),
            [
              "Synthetic Column 00",
              "Synthetic Column 01",
              "Synthetic Column 02",
            ],
          );
          assert.deepEqual(
            (
              await headerRows
                .nth(2)
                .getByRole("columnheader")
                .allTextContents()
            ).slice(0, 3),
            ["1 Year", "2 Years", "3 Years"],
          );
          const zoom = page.getByRole("group", { name: "Matrix zoom" });
          const percentage = zoom.getByLabel("Zoom percentage");
          const zoomIn = zoom.getByRole("button", { name: "Zoom in" });
          const zoomOut = zoom.getByRole("button", { name: "Zoom out" });
          const reset = zoom.getByRole("button", { name: "Reset zoom" });
          const matrixBeforeZoom = await get();
          assert.equal(await percentage.textContent(), "100%");
          for (let i = 0; i < 5; i++) await zoomOut.click();
          assert.ok(await zoomOut.isDisabled());
          for (let level = 50; level <= 150; level += 10) {
            assert.equal(await percentage.textContent(), `${level}%`);
            const geometry = await scroll.evaluate((el) => {
              el.scrollLeft = 0;
              el.scrollTop = 0;
              const cells = {
                rect(selector: string) {
                  return el.querySelector(selector)!.getBoundingClientRect();
                },
              };
              const category = cells.rect(
                "thead tr:first-child th:first-child",
              );
              const position = cells.rect(
                "thead tr:first-child th:nth-child(2)",
              );
              el.scrollLeft = 700;
              el.scrollTop = 250;
              const course = cells.rect(
                "thead tr:nth-child(2) th:nth-child(2)",
              );
              const group = cells.rect("thead tr:first-child th:nth-child(4)");
              const frequency = cells.rect(
                "thead tr:nth-child(3) th:nth-child(2)",
              );
              return {
                scrollX: el.scrollLeft,
                scrollY: el.scrollTop,
                categoryShift:
                  cells.rect("thead tr:first-child th:first-child").left -
                  category.left,
                positionShift:
                  cells.rect("thead tr:first-child th:nth-child(2)").left -
                  position.left,
                bodyPositionShift:
                  cells.rect("tbody tr:first-child th:nth-child(2)").left -
                  position.left,
                headerOffset:
                  cells.rect("thead").top - el.getBoundingClientRect().top,
                courseWidth: course.width,
                alignment: [
                  position.left - category.right,
                  group.left - course.left,
                  course.left - frequency.left,
                  frequency.left -
                    cells.rect("tbody tr:first-child td:nth-of-type(2)").left,
                  course.bottom - frequency.top,
                ],
              };
            });
            assert.ok(
              geometry.scrollX > 0 && geometry.scrollY > 0,
              `scroll at ${level}%`,
            );
            assert.ok(Math.abs(geometry.courseWidth - 156 * (level / 100)) < 2);
            for (const offset of [
              geometry.categoryShift,
              geometry.positionShift,
              geometry.bodyPositionShift,
              geometry.headerOffset,
              ...geometry.alignment,
            ]) {
              assert.ok(
                Math.abs(offset) < 2,
                `alignment at ${level}%: ${JSON.stringify(geometry)}`,
              );
            }
            if (level < 150) await zoomIn.click();
          }
          assert.ok(await zoomIn.isDisabled());
          await reset.click();
          assert.equal(await percentage.textContent(), "100%");
          assert.deepEqual(await get(), matrixBeforeZoom);
          await scroll.evaluate((el) => {
            el.scrollLeft = 0;
            el.scrollTop = 0;
          });
          const shots = path.join(root, "artifacts/test-results/hse-matrix");
          mkdirSync(shots, { recursive: true });
          await page.evaluate(
            "document.documentElement.classList.remove('dark')",
          );
          await page.screenshot({
            animations: "disabled",
            path: path.join(shots, "light.png"),
            fullPage: true,
          });
          const light = await page.evaluate<string>(
            `getComputedStyle(document.querySelector('[data-testid="matrix-scroll"] th')).backgroundColor`,
          );
          await page.evaluate("document.documentElement.classList.add('dark')");
          await page.screenshot({
            animations: "disabled",
            path: path.join(shots, "dark.png"),
            fullPage: true,
          });
          const dark = await page.evaluate<string>(
            `getComputedStyle(document.querySelector('[data-testid="matrix-scroll"] th')).backgroundColor`,
          );
          assert.notEqual(light, dark);
          const download = page.waitForEvent("download");
          await page
            .getByRole("button", { name: "Export Excel", exact: true })
            .click();
          assert.equal(
            (await download).suggestedFilename(),
            "LENOG-HSE-Matrix.xlsx",
          );
          await page.setViewportSize({ width: 390, height: 844 });
          for (let i = 0; i < 5; i++) await zoomIn.click();
          const mobile = await scroll.evaluate((el) => {
            el.scrollLeft = 300;
            el.scrollTop = 200;
            return {
              scrollX: el.scrollLeft,
              scrollY: el.scrollTop,
              pinnedWidth:
                el
                  .querySelector("thead tr:first-child th:nth-child(2)")!
                  .getBoundingClientRect().right -
                el.getBoundingClientRect().left,
              width: el.clientWidth,
            };
          });
          assert.ok(mobile.scrollX > 0 && mobile.scrollY > 0);
          assert.ok(mobile.pinnedWidth < mobile.width * 0.6);
          assert.ok(
            await page.evaluate(
              "document.documentElement.scrollWidth<=window.innerWidth",
            ),
          );
          await scroll.screenshot({
            animations: "disabled",
            path: path.join(shots, "mobile.png"),
          });
          await page.goto(`${ui}/hse/training/register`, {
            waitUntil: "domcontentloaded",
          });
          await page
            .getByText("Synthetic existing register", { exact: true })
            .waitFor();
          await page
            .getByRole("navigation", { name: "HSE Training sections" })
            .getByRole("link", { name: "HSE Matrix", exact: true })
            .click();
          await percentage.waitFor();
          assert.equal(await percentage.textContent(), "150%");
          const archiveCategoryId = await create("categories", {
            name: "Browser category to archive",
          });
          const archivePositionId = await create("positions", {
            name: "Browser position to archive",
            categoryId: archiveCategoryId,
          });
          await page.reload({ waitUntil: "domcontentloaded" });
          for (const [section, name, table, id, list] of [
            [
              "Manage Positions",
              "Browser position to archive",
              "hse_matrix_positions",
              archivePositionId,
              "positions",
            ],
            [
              "Manage Job Categories",
              "Browser category to archive",
              "hse_matrix_job_categories",
              archiveCategoryId,
              "categories",
            ],
          ] as const) {
            await page
              .getByRole("button", { name: section, exact: true })
              .click();
            const managerDialog = page.getByRole("dialog", {
              name: section,
              exact: true,
            });
            const icon = managerDialog.getByRole("button", {
              name: `Archive ${name}`,
              exact: true,
            });
            await icon.click();
            const dialog = page.getByRole("dialog", {
              name: `Archive ${name}?`,
              exact: true,
            });
            await dialog
              .getByRole("button", { name: "Cancel", exact: true })
              .click();
            await dialog.waitFor({ state: "hidden" });
            assert.ok((await get())[list].some((record) => record.id === id));
            await icon.click();
            const response = page.waitForResponse(
              (r) =>
                r.url().endsWith(`/${id}/archive`) &&
                r.request().method() === "POST",
            );
            await dialog
              .getByRole("button", { name: "Archive", exact: true })
              .click();
            assert.equal((await response).status(), 200);
            await dialog.waitFor({ state: "hidden" });
            await icon.waitFor({ state: "hidden" });
            assert.ok(!(await get())[list].some((record) => record.id === id));
            assert.equal(
              (
                await pool!.query(
                  `SELECT count(*) FROM ${table} WHERE id=$1 AND archived_at IS NOT NULL`,
                  [id],
                )
              ).rows[0].count,
              "1",
            );
            await managerDialog
              .getByRole("button", { name: "Close", exact: true })
              .click();
            await managerDialog.waitFor({ state: "hidden" });
            assert.equal(
              await page
                .getByTestId("matrix-scroll")
                .getByText(name, { exact: true })
                .count(),
              0,
            );
          }
          const archiveId = await create("training-types", {
            name: "Browser archive confirmation",
            frequencyUnit: "no_expiry",
            frequencyValue: null,
          });
          await page.reload({ waitUntil: "domcontentloaded" });
          await page
            .getByRole("button", { name: "Manage Training Types", exact: true })
            .click();
          const archiveIcon = page.getByRole("button", {
            name: "Archive Browser archive confirmation",
            exact: true,
          });
          await archiveIcon.click();
          const simpleDialog = page.getByRole("dialog", {
            name: "Archive Browser archive confirmation?",
            exact: true,
          });
          await simpleDialog
            .getByRole("button", { name: "Cancel", exact: true })
            .click();
          await simpleDialog.waitFor({ state: "hidden" });
          assert.ok(
            (await get()).trainingTypes.some(
              (record) => record.id === archiveId,
            ),
          );
          await archiveIcon.click();
          const archivedResponse = page.waitForResponse(
            (response) =>
              response.url().endsWith(`/${archiveId}/archive`) &&
              response.request().method() === "POST",
          );
          await simpleDialog
            .getByRole("button", { name: "Archive", exact: true })
            .click();
          assert.equal((await archivedResponse).status(), 200);
          await simpleDialog.waitFor({ state: "hidden" });
          assert.ok(
            !(await get()).trainingTypes.some(
              (record) => record.id === archiveId,
            ),
          );
          assert.equal(
            (
              await pool!.query(
                "SELECT count(*) FROM hse_matrix_training_types WHERE id=$1 AND archived_at IS NOT NULL",
                [archiveId],
              )
            ).rows[0].count,
            "1",
          );
          await page.keyboard.press("Escape");
          await page.route("**/api/hse/training/matrix", (route) =>
            route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({
                canManage: true,
                categories: [],
                positions: [],
                trainingTypes: [],
                requirements: [],
              }),
            }),
          );
          await page.goto(`${ui}/hse/training/matrix`, {
            waitUntil: "domcontentloaded",
          });
          await page
            .getByRole("heading", {
              name: "Your training matrix is ready to set up",
            })
            .waitFor();
          await page
            .getByRole("button", { name: "Add Training Type", exact: true })
            .waitFor();
          await page.screenshot({
            animations: "disabled",
            path: path.join(shots, "empty.png"),
            fullPage: true,
          });
          await context.close();
          const reader = await browser.newContext();
          await reader.addCookies([
            { name: "session", value: "matrix-test-2", url: ui },
          ]);
          await reader.route("https://fonts.googleapis.com/**", (route) =>
            route.abort(),
          );
          const readPage = await reader.newPage();
          await readPage.goto(`${ui}/hse/training/matrix`, {
            waitUntil: "domcontentloaded",
          });
          await readPage
            .getByText(
              "View only. HSE administrators manage job categories, positions and training requirements.",
              { exact: true },
            )
            .waitFor();
          assert.equal(
            await readPage
              .getByRole("button", { name: "Add Job Category", exact: true })
              .count(),
            0,
          );
          assert.ok(await readPage.getByRole("checkbox").first().isDisabled());
          await reader.close();
          assert.deepEqual(errors, []);
        },
      );
      await t.test(
        "existing training, attendance and manpower records unchanged",
        async () => {
          for (let i = 0; i < protectedTables.length; i++)
            assert.deepEqual(
              (
                await pool!.query(
                  `SELECT to_jsonb(t) AS row FROM ${protectedTables[i]} t ORDER BY id`,
                )
              ).rows,
              snapshots[i].rows,
            );
        },
      );
    } finally {
      await browser?.close();
      if (vite && vite.exitCode === null) {
        const exited = once(vite, "exit");
        vite.kill("SIGTERM");
        await exited;
      }
      if (server)
        await new Promise<void>((resolve, reject) =>
          server!.close((e) => (e ? reject(e) : resolve())),
        );
      await runtimePool?.end();
      await pool?.end();
      if (started)
        execFileSync(
          "pg_ctl",
          ["-D", pgData, "-m", "immediate", "-w", "stop"],
          { stdio: "pipe" },
        );
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
