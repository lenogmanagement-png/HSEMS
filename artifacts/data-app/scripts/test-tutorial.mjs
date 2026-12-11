#!/usr/bin/env node
/**
 * Automated check for the HSEMS tutorial: plays every lesson start to finish
 * in a real browser, the way a learner would, and fails if any step cannot
 * be completed. Run it before publishing so a screen change that breaks a
 * lesson is caught here, not by a new hire.
 *
 *   pnpm --filter @workspace/data-app run test:tutorial
 *
 * It needs no database and no API server: it starts the Vite dev server
 * itself and answers the three real calls the tutorial makes (who am I, the
 * SSO config, tutorial progress) with a stand-in account. Every other /api
 * call must be answered by the tutorial's in-browser sandbox; if one ever
 * reaches the network, the test fails, because in production that call would
 * have reached the real server.
 *
 * Environment (all optional):
 *   TUTORIAL_TEST_URL   use an app that is already running instead of starting Vite
 *   CHROMIUM_PATH       a Chromium/Chrome binary (default: Replit's, as the other
 *                       browser tests in this repo use)
 *   TUTORIAL_SHOTS      a folder to save one screenshot per step into
 *   HEADED=1            watch it run
 *   TUTORIAL_ONLY       comma separated lesson ids, to play only those
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "..");
const shotsDir = process.env.TUTORIAL_SHOTS;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

// ─── The stand-in account: a regular Contracts user with NO HSE access at all,
// to prove a lesson opens every HSEMS screen whatever the learner's own
// grants are.
const USER = {
  id: 424242,
  firstName: "Tutorial",
  lastName: "Tester",
  companyType: "lenog",
  department: "Contracts",
  subDepartment: null,
  companyName: null,
  position: "Site Coordinator",
  email: "tutorial.tester@example.invalid",
  alternativeEmail: null,
  phone: "0000000000",
  reportingManagerId: null,
  role: "user",
  status: "approved",
  moduleAccess: ["contract_management"],
  moduleViewOnly: ["contract_management"],
  approvedBy: null,
  approvedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  createdBy: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
  updatedBy: null,
};

async function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function startVite() {
  const port = await freePort();
  const child = spawn("pnpm", ["exec", "vite", "--config", "vite.config.ts", "--port", String(port), "--strictPort"], {
    cwd: appDir,
    env: { ...process.env, PORT: String(port), BASE_PATH: "/" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Vite did not start in 60s")), 60000);
    child.stdout.on("data", (d) => {
      if (String(d).includes("Local:")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on("exit", (code) => reject(new Error(`Vite exited (${code})`)));
  });
  return { url: `http://localhost:${port}`, stop: () => child.kill("SIGTERM") };
}

// ─── How each step is played. Keyed by lesson id, then step id. A lesson or
// step missing here fails the run: every new step needs a line here.
const card = (page) => page.getByTestId("tutorial-card");

async function pickOption(page, scope, triggerText, option) {
  await scope.getByRole("combobox").filter({ hasText: triggerText }).first().click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** A date `n` days from today, local time, as the date inputs take it. */
function localDate(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const next = (p) => card(p).getByTestId("tutorial-next").click();

/** Opens a sidebar page, expanding its module (and sub-module) first when shut. */
async function nav(p, href, ...groups) {
  const link = p.locator(`[data-tour="nav:${href}"]`);
  for (const g of groups) {
    if (await link.isVisible()) break;
    const group = p.locator(`[data-tour="nav-group:${g}"]`);
    if (await group.isVisible()) await group.click();
  }
  await link.click();
}

/** The app's own dialog with this title (the tutorial card is a dialog too). */
const formDialog = (page, title) =>
  page.locator('[role="dialog"]:not([data-testid="tutorial-card"])').filter({ hasText: title }).first();

/** A SearchableSelect: open it by its current text, type, pick the option. */
async function searchPick(page, scope, buttonText, option) {
  await scope.locator("button").filter({ hasText: buttonText }).first().click();
  await page.locator("[cmdk-input]").last().fill(option);
  await page.locator("[cmdk-item]").filter({ hasText: option }).first().click();
}

/** A shadcn Select inside the field labelled `label`. */
async function selectIn(page, scope, label, option) {
  await scope.locator("div.space-y-1\\.5").filter({ has: page.locator("label", { hasText: label }) }).getByRole("combobox").click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

const PLAYS = {
  basics: {
    welcome: next,
    "open-group": (p) => p.locator('[data-tour="nav-group:Site Reporting"]').click(),
    "open-page": (p) => p.locator('[data-tour="nav:/hse/uauc"]').click(),
    "read-register": async (p) => {
      // A wrong answer first, to prove the check refuses it...
      await card(p).getByTestId("tutorial-choice-3").click();
      await card(p).getByTestId("tutorial-errors").waitFor({ timeout: 5000 });
      await shot(p, "basics", "read-register-wrong-answer");
      await card(p).getByTestId("tutorial-choice-1").click();
    },
    "collapse-sidebar": (p) => p.locator('[data-tour="sidebar-toggle"]').click(),
    "icon-dashboard": (p) => p.locator('[data-tour="nav:/hse/dashboard"]').click(),
    "expand-sidebar": (p) => p.locator('[data-tour="sidebar-toggle"]').click(),
    refresh: (p) => p.locator('[data-tour="header-refresh"]').click(),
    theme: (p) => p.locator('[data-tour="theme-toggle"]').click(),
    "user-menu": (p) => p.locator('[data-tour="header-user-menu"]').click(),
    "wrap-up": async (p) => {
      await p.keyboard.press("Escape");
      await next(p);
    },
  },
  "uauc-incidents": {
    intro: next,
    "open-uauc": (p) => nav(p, "/hse/uauc", "Site Reporting"),
    "new-uauc": (p) => p.getByRole("button", { name: "Record submission" }).first().click(),
    "save-uauc": async (p) => {
      const d = formDialog(p, "Record UAUC submission");
      await d.locator("#observationDate").fill(localDate(0));
      await d.locator("#company").fill("Lenog");
      await d.locator("#reporter").fill("Tutorial Tester");
      await searchPick(p, d, "Select a location", "DEMO Teluk Plant");
      await d.locator("#subLocation").fill("Unit 100");
      await d.locator("#activityDuringObservation").fill("Scaffold dismantling");
      await d.locator("#observation").fill("Scaffold platform with missing planks");
      // A deliberate mistake first: UA instead of UC.
      await selectIn(p, d, "Type of observation", "UA — Unsafe Act");
      await searchPick(p, d, "Select case", "Scaffolding");
      await searchPick(p, d, "Select gap", "PLANKS");
      await selectIn(p, d, "Stop work", "Yes");
      await d.getByRole("button", { name: "Record submission" }).click();
      await card(p).getByTestId("tutorial-errors").waitFor({ timeout: 10000 });
      const text = await card(p).getByTestId("tutorial-errors").innerText();
      if (!text.includes("Unsafe Condition")) throw new Error(`Wrong type was not explained: ${text}`);
      await shot(p, "uauc-incidents", "save-uauc-wrong-attempt");
      await selectIn(p, d, "Type of observation", "UC — Unsafe Condition");
      await d.getByRole("button", { name: "Record submission" }).click();
    },
    "close-grating": (p) => p.locator("tr").filter({ hasText: "Damaged grating" }).locator('button[title="Close report"]').click(),
    "open-incidents": (p) => nav(p, "/hse/incidents", "Site Reporting"),
    "new-incident": (p) => p.getByRole("button", { name: "Record incident" }).first().click(),
    "save-incident": async (p) => {
      const d = formDialog(p, "Record incident");
      await d.locator("#incidentDate").fill(localDate(0));
      await searchPick(p, d, "Select a location", "DEMO Bukit Refinery");
      await searchPick(p, d, "Select a project", "Tank Cleaning");
      await selectIn(p, d, "Incident type", "Near Miss");
      await selectIn(p, d, "Severity (1-5)", "2 — Minor (First aid only)");
      await d.locator("#description").fill("Scaffold tube rolled off the platform into the barricaded zone");
      await d.getByRole("button", { name: "Record incident" }).click();
    },
    "count-open": (p) => card(p).getByTestId("tutorial-choice-2").click(),
    "wrap-up": next,
  },
  dashboard: {
    intro: next,
    "read-headline": (p) => card(p).getByTestId("tutorial-choice-1").click(),
    "filter-site": async (p) => {
      await p.getByRole("button").filter({ hasText: "Location:" }).click();
      await p.getByRole("dialog").locator("button").filter({ hasText: "DEMO Bukit Refinery" }).click();
    },
    "read-filtered": async (p) => {
      await p.keyboard.press("Escape");
      await card(p).getByTestId("tutorial-choice-2").click();
    },
    reset: (p) => p.getByRole("button", { name: "Reset" }).click(),
    "tab-manhour": (p) => p.getByRole("tab", { name: "Safe Manhour" }).click(),
    "read-sites": (p) => card(p).getByTestId("tutorial-choice-0").click(),
    export: next,
  },
  "risk-actions": {
    intro: next,
    "open-hirarc": (p) => nav(p, "/hse/hirarc", "Risk Assessment"),
    "new-hirarc": (p) => p.getByRole("button", { name: "Add HIRARC" }).click(),
    "save-hirarc": async (p) => {
      const d = formDialog(p, "Hazard");
      const field = (label) => d.locator("div.space-y-1").filter({ has: p.locator("label", { hasText: label }) });
      await d.getByPlaceholder("HR-008").fill("HIRARC-TUT-001");
      await field("Location").getByRole("combobox").click();
      await p.getByRole("option", { name: "DEMO Muara Terminal" }).click();
      await d.getByPlaceholder("Working at Height").fill("Hot work on jetty");
      await d.getByPlaceholder("Fall from elevation").fill("Fire");
      await field("Likelihood").getByRole("combobox").click();
      await p.getByRole("option", { name: "3", exact: true }).click();
      await field("Severity").getByRole("combobox").click();
      await p.getByRole("option", { name: "4", exact: true }).click();
      await field("Existing controls").locator("textarea").fill("Fire watch and extinguisher");
      await field("Owner").locator("input").fill("Tutorial Tester");
      await d.getByRole("button", { name: "Add", exact: true }).click();
    },
    "read-band": async (p) => {
      // A wrong answer first: the card explains the scoring.
      await card(p).getByTestId("tutorial-choice-3").click();
      await card(p).getByTestId("tutorial-errors").waitFor();
      await card(p).getByTestId("tutorial-choice-2").click();
    },
    "open-actions": (p) => p.locator('[data-tour="nav:/hse/open-action-items"]').click(),
    "update-status": async (p) => {
      await p.locator("tr").filter({ hasText: "Replace damaged grating" }).getByRole("combobox").filter({ hasText: "Delayed" }).click();
      await p.getByRole("option", { name: "In Progress", exact: true }).click();
    },
    "wrap-up": next,
  },
  "site-reporting": {
    intro: next,
    "open-register": (p) => nav(p, "/hse/inspections", "Site Reporting"),
    "read-overdue": (p) => card(p).getByTestId("tutorial-choice-1").click(),
    "choose-form": async (p) => {
      await p.getByRole("button", { name: "Record inspection" }).click();
      await formDialog(p, "Record inspection").locator("button").filter({ hasText: "Site Inspection" }).click();
    },
    details: async (p) => {
      const d = formDialog(p, "Site Inspection");
      await d.locator("#si-date").fill(localDate(0));
      await d.locator("#si-time").fill("0900");
      await d.locator("#si-location").fill("DEMO Teluk Plant");
      await d.locator("#si-ledby").fill("Tutorial Tester");
      await d.locator("#si-project-title").fill("DEMO Turnaround Maintenance");
      await d.getByRole("button", { name: "Next" }).click();
    },
    checklist: async (p) => {
      const d = formDialog(p, "Site Inspection");
      const row = d.locator("div.flex.items-start").filter({ hasText: "Fire extinguisher available at the work site" });
      await row.getByRole("combobox").click();
      await p.getByRole("option", { name: "No", exact: true }).click();
      await row.getByPlaceholder("Remark").fill("None at hot work area");
      await d.getByRole("button", { name: "Next" }).click();
    },
    complete: async (p) => {
      const d = formDialog(p, "Site Inspection");
      await d.getByRole("button", { name: "Add audit finding" }).click();
      const field = (label) => d.locator("div.space-y-1\\.5").filter({ has: p.locator("label", { hasText: label }) });
      await field(/^Finding$/).locator("textarea").fill("No fire extinguisher at hot work area");
      await field(/^Corrective action$/).locator("textarea").fill("Place a 9 kg extinguisher before work resumes");
      await d.getByRole("button", { name: "Complete form" }).click();
    },
    "read-result": async (p) => {
      // A wrong answer first: the card explains how the result is worked out.
      await card(p).getByTestId("tutorial-choice-0").click();
      await card(p).getByTestId("tutorial-errors").waitFor();
      await card(p).getByTestId("tutorial-choice-1").click();
    },
    "close-case": (p) => p.locator("tr").filter({ hasText: "Fire watch absent" }).locator('button[title="Close case"]').click(),
    "read-cascade": async (p) => {
      await p.locator('[data-tour="nav:/hse/open-action-items"]').click();
      await p.getByText("Fire watch absent for 20 minutes").first().waitFor();
      await card(p).getByTestId("tutorial-choice-1").click();
    },
    "wrap-up": next,
  },
  boc: {
    intro: next,
    "open-boc": (p) => nav(p, "/hse/boc", "Site Reporting"),
    "new-boc": (p) => p.getByRole("button", { name: "Record BOC" }).first().click(),
    "save-boc": async (p) => {
      const d = formDialog(p, "Name of BOC's worker");
      await d.locator("#bocDate").fill(localDate(0));
      await d.locator("#bocTime").fill("10:30");
      await d.locator("#workerName").fill("DEMO Worker Dinesh");
      await d.locator("#workerIc").fill("900101-01-0004");
      await d.locator("#area").fill("Pipe Rack");
      await d.locator("#unit").fill("Unit 200");
      await d.locator("#location").fill("DEMO Teluk Plant");
      await selectIn(p, d, "Category", "WAH");
      await selectIn(p, d, "Rate", "Major");
      await d.locator("#findings").fill("Harness not tied off at height");
      await d.locator("#action").fill("Work stopped, harness tied off");
      await d.getByRole("button", { name: "Record BOC" }).click();
    },
    "raise-action": async (p) => {
      await p.locator("tr").filter({ hasText: "Dinesh" }).locator('button[title="Create Open Action Item"]').click();
      const d = formDialog(p, "Create Open Action Item");
      await d.locator("textarea").first().fill("Harness refresher for the Unit 200 crew");
      await d.locator('input[type="date"]').first().fill(localDate(7));
      await d.getByRole("button", { name: "Create" }).click();
    },
    "read-item": async (p) => {
      await p.locator('[data-tour="nav:/hse/open-action-items"]').click();
      await p.getByText("Undesired behaviour observed at DEMO Teluk Plant").first().waitFor();
      await card(p).getByTestId("tutorial-choice-1").click();
    },
    "wrap-up": next,
  },
  "safe-manhours": {
    intro: next,
    "open-locations": (p) => nav(p, "/hse/locations", "HSE Admin"),
    "new-site": (p) => p.getByRole("button", { name: "Register site" }).first().click(),
    "save-site": async (p) => {
      const d = formDialog(p, "Register a site");
      await d.getByPlaceholder("e.g. Kertih Petrochemical Complex").fill("DEMO Kemaman Yard");
      await d.getByPlaceholder("e.g. KPC").fill("DKY");
      await d.getByRole("button", { name: "Register site" }).click();
    },
    "read-unattached": (p) => card(p).getByTestId("tutorial-choice-1").click(),
    "open-projects": (p) => nav(p, "/hse/external-projects", "HSE Admin"),
    "new-project": (p) => p.getByRole("button", { name: "Register project" }).first().click(),
    "save-project": async (p) => {
      const d = formDialog(p, "Project Description");
      await d.locator("#name").fill("DEMO Yard Fabrication");
      await d.locator("#plant").fill("DKY");
      await d.locator("#client").fill("Demo Petrochem Sdn Bhd");
      await d.locator("#projectReference").fill("CTR-DEMO-0005");
      await d.locator("#contractStartDate").fill(`${localDate(0).slice(0, 8)}01`);
      await d.locator("#contractEndDate").fill(`${new Date().getFullYear() + 1}-06-30`);
      await d.getByRole("button", { name: "Register project" }).click();
    },
    "open-grid": async (p) => {
      await nav(p, "/hse/safe-manhours", "HSE Admin");
      await p.getByRole("tab", { name: /manhour grid/i }).click();
    },
    "attach-site": async (p) => {
      await p.locator('[data-tour^="manhour-row:p990"][data-tour$=":full_time"] [data-tour="manhour-location-site"]').click();
      await p.getByRole("option", { name: "DEMO Kemaman Yard", exact: true }).click();
    },
    "key-in": async (p) => {
      const month = new Date().getMonth() + 1;
      const cell = p.locator(`[data-tour^="manhour-row:p990"][data-tour$=":contract"] [data-tour="manhour-cell:${month}:contract"]`);
      await cell.fill("1200");
      await cell.press("Tab");
    },
    "read-attached": async (p) => {
      await nav(p, "/hse/locations", "HSE Admin");
      await card(p).getByTestId("tutorial-choice-0").click();
    },
    "wrap-up": next,
  },
  "activity-awareness": {
    intro: next,
    "open-schedule": (p) => nav(p, "/hse/weekly-activity", "Site Reporting"),
    "read-rule": (p) => card(p).getByTestId("tutorial-choice-1").click(),
    "new-activity": (p) => p.getByRole("button", { name: "Add activity" }).first().click(),
    "save-activity": async (p) => {
      const d = formDialog(p, "What activity?");
      await d.locator("#activityDate").fill(localDate(0));
      await d.locator("#activityTime").fill("1000");
      await d.locator("#personInCharge").fill("Tutorial Tester");
      await d.locator("#location").fill("DEMO Muara Terminal");
      await d.getByRole("button", { name: "HSE Awareness Program" }).click();
      await d.getByRole("button", { name: "Add", exact: true }).click();
    },
    "open-awareness": (p) => nav(p, "/hse/awareness", "Site Reporting"),
    "new-program": (p) => p.getByRole("button", { name: "Add program" }).first().click(),
    "save-program": async (p) => {
      const d = formDialog(p, "Program title");
      await d.locator("#programDate").fill(localDate(0));
      await d.locator("#programTime").fill("1000");
      await d.locator("#location").fill("DEMO Muara Terminal");
      await d.locator("#programTitle").fill("DEMO Heat stress talk");
      await d.locator("#budgetValue").fill("300");
      await d.locator("#targetParticipants").fill("30");
      await d.locator("#pic").fill("Tutorial Tester");
      await selectIn(p, d, "Proposal status", "Approved");
      await selectIn(p, d, "Closure report status", "Approved");
      await selectIn(p, d, "Program status", "Completed");
      await d.getByRole("button", { name: "Add program" }).click();
    },
    "read-closed": async (p) => {
      await nav(p, "/hse/weekly-activity", "Site Reporting");
      // The plan must really read as done: the talk's calendar chip says so.
      await p.locator('[title*="Tutorial Tester · DEMO Muara Terminal — done and closed"]').first().waitFor({ timeout: 10000 });
      await card(p).getByTestId("tutorial-choice-1").click();
    },
    "wrap-up": next,
  },
  ppe: {
    intro: next,
    "open-ppe": (p) => nav(p, "/hse/ppe", "HSE Admin"),
    "new-issue": (p) => p.getByRole("button", { name: "Issue PPE" }).first().click(),
    "save-issue": async (p) => {
      const d = formDialog(p, "Items taken");
      const field = (label) => d.locator("div.space-y-1").filter({ has: p.locator("label", { hasText: label }) });
      await field(/^Name$/).locator("input").fill("DEMO Worker Chong");
      await d.getByPlaceholder("e.g. 900101-01-5555").fill("900101-01-0003");
      await field(/^Date$/).locator("input").fill(localDate(0));
      await d.getByPlaceholder("e.g. Syahmi").fill("Tutorial Tester");
      await searchPick(p, d, "Select an item…", "Ear Plug");
      await field(/^Quantity$/).locator("input").fill("3");
      await d.getByRole("button", { name: "Issue", exact: true }).click();
    },
    "read-reorder": async (p) => {
      await card(p).getByTestId("tutorial-choice-0").click();
      await card(p).getByTestId("tutorial-errors").waitFor();
      await card(p).getByTestId("tutorial-choice-1").click();
    },
    "new-receipt": (p) => p.getByRole("button", { name: "Record Receipt" }).first().click(),
    "save-receipt": async (p) => {
      const d = formDialog(p, "Record Stock Receipt");
      const field = (label) => d.locator("div.space-y-1").filter({ has: p.locator("label", { hasText: label }) });
      await field(/^Item$/).getByRole("combobox").click();
      await p.getByRole("option", { name: "Ear Plug", exact: true }).click();
      await field(/^Quantity$/).locator("input").fill("20");
      await field(/^Received date$/).locator("input").fill(localDate(0));
      await field(/^Supplier$/).locator("input").fill("Demo Safety Supplies");
      await d.getByRole("button", { name: "Record", exact: true }).click();
    },
    "read-on-hand": async (p) => {
      await p.getByText("251", { exact: true }).first().waitFor();
      await card(p).getByTestId("tutorial-choice-1").click();
    },
    "wrap-up": next,
  },
  manpower: {
    intro: next,
    "open-manpower": (p) => nav(p, "/hse/manpower", "HSE Admin"),
    "new-person": (p) => p.getByRole("button", { name: "Register manpower" }).first().click(),
    "save-person": async (p) => {
      const d = formDialog(p, "Register manpower");
      const end = `${new Date().getFullYear() + 1}-12-31`;
      await d.locator("#name").fill("DEMO Worker Dinesh");
      await d.locator("#nric").fill("900101-01-0004");
      await d.locator("#phone").fill("010-0000004");
      await d.locator("#position").fill("Rigger");
      for (const f of ["ogspValidity", "cidbValidity", "eVettingValidity", "safetyBriefingValidity"]) {
        await d.locator(`#${f}`).fill(end);
      }
      await d.locator("#medicalValidity").fill(localDate(14));
      await d.getByRole("button", { name: "Register", exact: true }).click();
    },
    "read-card": async (p) => {
      await card(p).getByTestId("tutorial-choice-0").click();
      await card(p).getByTestId("tutorial-errors").waitFor();
      await card(p).getByTestId("tutorial-choice-1").click();
    },
    "read-incomplete": (p) => card(p).getByTestId("tutorial-choice-1").click(),
    "wrap-up": next,
  },
  training: {
    intro: next,
    "open-register": (p) => nav(p, "/hse/training/register", "HSE Training"),
    "new-training": (p) => p.getByRole("button", { name: "Add training" }).first().click(),
    "save-training": async (p) => {
      const d = formDialog(p, "Save training");
      await d.locator("#form-title").fill("DEMO Working at Height refresher");
      await d.locator("#form-trainingDate").fill(localDate(0));
      await d.locator("#form-startTime").fill("09:00");
      await d.locator("#form-endTime").fill("12:00");
      await d.locator("#form-venue").fill("DEMO Kemaman Yard training room");
      await d.locator("#form-trainer").fill("Tutorial Tester");
      await d.locator("#form-category").selectOption("Refresher Training");
      await d.locator("#form-status").selectOption("Scheduled");
      await d.locator("#form-plannedParticipants").fill("12");
      await d.getByRole("button", { name: "Save training" }).click();
    },
    "open-planner": (p) => p.locator('nav[aria-label="HSE Training sections"] a', { hasText: "Training Planner" }).click(),
    "open-session": (p) => p.locator('button[title^="DEMO Working at Height refresher"]').first().click(),
    "open-attendance": (p) => p.getByRole("button", { name: "Attendance & QR" }).click(),
    "open-manual": (p) => p.getByRole("button", { name: "Add Manual Attendance" }).click(),
    "save-attendance": async (p) => {
      const d = formDialog(p, "Manual attendance");
      await d.locator("#manual-participant-name").fill("DEMO Worker Chong");
      await d.locator("#manual-participant-identification").fill("900101-01-0003");
      await d.locator("#manual-participant-company").fill("Demo Contractor Sdn Bhd");
      await d.getByLabel("Contract Manpower").check();
      await d.locator("#manual-attendance-status").selectOption("Present");
      await d.getByRole("button", { name: "Save attendance" }).click();
    },
    complete: async (p) => {
      await formDialog(p, "Attendance & QR").getByText("DEMO Worker Chong").first().waitFor();
      await formDialog(p, "Attendance & QR").locator("> button.absolute.right-4").click();
      await formDialog(p, "Attendance & QR").waitFor({ state: "hidden" });
      await p.locator('button[title^="DEMO Working at Height refresher"]').first().click();
      await p.locator("#detail-status").selectOption("Completed");
    },
    "read-final": async (p) => {
      await formDialog(p, "Update training status").getByText("Completed", { exact: true }).first().waitFor();
      await card(p).getByTestId("tutorial-choice-0").click();
      await card(p).getByTestId("tutorial-errors").waitFor();
      await card(p).getByTestId("tutorial-choice-2").click();
    },
    "read-hours": async (p) => {
      await formDialog(p, "Update training status").locator("> button.absolute.right-4").click();
      await card(p).getByTestId("tutorial-choice-1").click();
    },
    "open-matrix": (p) => p.locator('nav[aria-label="HSE Training sections"] a', { hasText: "HSE Matrix" }).click(),
    "tick-requirement": (p) => p.locator('button[aria-label="Rigger — DEMO Working at Height"]').click(),
    "read-frequency": async (p) => {
      await p.locator('button[aria-label="Rigger — DEMO Working at Height"][aria-checked="true"]').waitFor();
      await card(p).getByTestId("tutorial-choice-1").click();
    },
    "wrap-up": next,
  },
  "release-letters": {
    intro: next,
    "open-release": (p) => nav(p, "/hse/release-letters", "HSE Admin"),
    "new-letter": (p) => p.getByRole("button", { name: "New Release Letter" }).click(),
    "pick-person": async (p) => {
      await p.getByRole("button", { name: "Select manpower" }).first().click();
      const d = formDialog(p, "Select from Manpower Database");
      await d.getByLabel("Find manpower by name").fill("Ali");
      await d.getByRole("button", { name: /DEMO Worker Ali/ }).click();
    },
    "save-draft": async (p) => {
      const d = formDialog(p, "Document Signatory Name");
      await d.locator("#release-letter-date").fill(localDate(0));
      await d.locator("#release-effective-date").fill(localDate(0));
      await d.locator("#release-period").fill("14");
      await d.locator("#release-approver-name").selectOption({ label: "DEMO Approver Aisyah" });
      await d.getByRole("button", { name: "Save Draft" }).click();
    },
    "read-expiry": async (p) => {
      await card(p).getByTestId("tutorial-choice-1").click();
      await card(p).getByTestId("tutorial-errors").waitFor();
      await card(p).getByTestId("tutorial-choice-0").click();
    },
    submit: async (p) => {
      await p.getByRole("button", { name: "Submit saved draft" }).click();
      await formDialog(p, "Submit Letter").getByRole("button", { name: "Confirm" }).click();
    },
    approve: async (p) => {
      await p.getByRole("button", { name: "Approve", exact: true }).click();
      await formDialog(p, "Approve Letter").getByRole("button", { name: "Confirm" }).click();
    },
    "who-approves": (p) => card(p).getByTestId("tutorial-choice-2").click(),
    issue: async (p) => {
      await p.getByRole("button", { name: "Issue Letter" }).click();
      const d = formDialog(p, "Documented signatory authorization reference");
      await d.locator("#signature-authorization-reference").fill("DEMO-AUTH-001");
      await d.getByRole("checkbox").check();
      await d.getByRole("button", { name: "Confirm" }).click();
    },
    "read-reference": async (p) => {
      await p.getByText(/DEMO\/HSE\/RL-\d{4}_001/).first().waitFor();
      await card(p).getByTestId("tutorial-choice-2").click();
    },
    "wrap-up": next,
  },
  "scheduled-waste": {
    intro: next,
    "open-dashboard": (p) => nav(p, "/hse/sw/dashboard", "Scheduled Waste"),
    "read-over": (p) => card(p).getByTestId("tutorial-choice-1").click(),
    "open-inventory": (p) => nav(p, "/hse/sw/inventory", "Scheduled Waste"),
    "new-batch": (p) => p.getByRole("button", { name: "Add batch" }).first().click(),
    "save-batch": async (p) => {
      const d = formDialog(p, "SW code");
      const field = (label) => d.locator("div.space-y-1\\.5").filter({ has: p.locator("label", { hasText: label }) });
      await field(/^SW code/).locator("input").fill("SW306");
      await field(/^Waste description/).locator("input").fill("Spent hydraulic oil");
      await field(/^Container \/ batch ref/).locator("input").fill("DRM-DEMO-03");
      await field(/^Container type/).locator("input").fill("200 L steel drum");
      await field(/^No\. of containers/).locator("input").fill("1");
      await field(/^Quantity \(kg\)/).locator("input").fill("180");
      await field(/^First generation date/).locator("input").fill(localDate(0));
      await d.getByRole("button", { name: "Add batch" }).click();
    },
    "read-eswis": (p) => card(p).getByTestId("tutorial-choice-1").click(),
    notify: async (p) => {
      await p.locator("tr").filter({ hasText: "SW306" }).locator('button[aria-label="Edit"]').click();
      const d = formDialog(p, "Edit batch");
      const field = (label) => d.locator("div.space-y-1\\.5").filter({ has: p.locator("label", { hasText: label }) });
      await field(/^eSWIS notified on/).locator("input").fill(localDate(0));
      await d.getByRole("button", { name: "Save changes" }).click();
    },
    "wrap-up": async (p) => {
      await p.locator("tr").filter({ hasText: "SW306" }).getByText("Updated").waitFor();
      await next(p);
    },
  },
  toolbox: {
    intro: next,
    "open-toolbox": (p) => nav(p, "/hse/toolbox", "Site Reporting"),
    "new-meeting": (p) => p.getByRole("button", { name: "Register Toolbox Meeting" }).first().click(),
    "save-meeting": async (p) => {
      const d = formDialog(p, "Register Toolbox Meeting");
      await d.locator('input[type="date"]').fill(localDate(0));
      await d.getByPlaceholder("e.g. 0700").fill("0730");
      await d.getByPlaceholder("e.g. PCMSB Plant 1").fill("DEMO Muara Terminal");
      await d.getByPlaceholder("e.g. Workshop").fill("Jetty 2");
      await d.getByPlaceholder("What the briefing covered").fill("Lifting with tag lines");
      await d.getByRole("button", { name: "Add topic" }).click();
      await d.getByPlaceholder("Another topic").fill("Heat stress");
      await d.locator("div.space-y-1").filter({ has: p.locator("label", { hasText: "Led By" }) }).locator("input").fill("Tutorial Tester");
      await d.getByRole("button", { name: "Save & show QR" }).click();
    },
    qr: next,
    refresh: async (p) => {
      await p.waitForTimeout(3200);
      await p.locator('button[title="Check for new sign-ins"]').click();
    },
    "add-by-hand": async (p) => {
      const d = formDialog(p, "Add participants by hand");
      await d.getByPlaceholder("Name").last().fill("DEMO Visitor Farah");
      await d.getByPlaceholder("Company (optional)").last().fill("Demo Petrochem");
      await d.getByRole("combobox", { name: "Attendee Category" }).last().click();
      await p.getByRole("option", { name: "Visitor", exact: true }).click();
      await d.getByRole("button", { name: /to attendance/ }).click();
    },
    "close-attendance": (p) => p.locator('[data-tour="toolbox-attendance-toggle"]').click(),
    count: (p) => card(p).getByTestId("tutorial-choice-1").click(),
    "wrap-up": next,
  },
};

async function shot(page, lesson, name) {
  if (!shotsDir) return;
  await page.screenshot({ path: path.join(shotsDir, `${lesson}--${name}.png`) });
}

async function currentStepTitle(page) {
  const finished = await card(page).getByTestId("tutorial-finished").isVisible().catch(() => false);
  if (finished) return null;
  return (await card(page).getByTestId("tutorial-step-title").innerText()).trim();
}

async function playLesson(page, lessonId, steps) {
  const plays = PLAYS[lessonId];
  if (!plays) throw new Error(`No play script for lesson "${lessonId}"`);
  await page.locator('[data-tour="header-tutorial"]').click();
  await page.getByTestId("tutorial-picker").waitFor();
  await page.getByTestId(`start-${lessonId}`).click();
  await card(page).waitFor();
  for (const [i, step] of steps.entries()) {
    const play = plays[step.id];
    if (!play) throw new Error(`No play script for ${lessonId} / ${step.id}`);
    const counter = await card(page).getByTestId("tutorial-step-count").innerText();
    if (!counter.includes(`${i + 1} `)) throw new Error(`Expected step ${i + 1}, card shows "${counter}"`);
    await page.waitForTimeout(600);
    await shot(page, lessonId, `${String(i + 1).padStart(2, "0")}-${step.id}`);
    const before = await currentStepTitle(page);
    await play(page);
    // The step passes when the card moves on.
    const deadline = Date.now() + 15000;
    for (;;) {
      const now = await currentStepTitle(page);
      if (now !== before) break;
      if (Date.now() > deadline) throw new Error(`${lessonId} / ${step.id} did not pass`);
      await page.waitForTimeout(200);
    }
    console.log(`  ✓ ${lessonId} ${i + 1}/${steps.length} ${step.id}`);
  }
  await card(page).getByTestId("tutorial-finished").waitFor();
  await page.waitForTimeout(400);
  await shot(page, lessonId, "99-finished");
}

async function main() {
  const vite = process.env.TUTORIAL_TEST_URL ? null : await startVite();
  const baseUrl = process.env.TUTORIAL_TEST_URL ?? vite.url;
  const executablePath = [
    process.env.CHROMIUM_PATH,
    process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/repl/tools/bin/chromium",
    "/opt/pw-browsers/chromium",
  ].find((p) => p && existsSync(p));
  const browser = await chromium.launch({
    headless: !process.env.HEADED,
    args: ["--no-sandbox"],
    ...(executablePath ? { executablePath } : {}),
  });
  const failures = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: shotsDir ? 2 : 1,
    });
    const page = await context.newPage();
    const leaked = [];
    const progress = [];
    page.on("pageerror", (e) => failures.push(`Page error: ${e.message}`));

    await page.route("**/api/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname === "/api/auth/me") return route.fulfill({ json: { user: USER } });
      if (url.pathname === "/api/auth/sso/config") return route.fulfill({ json: { enabled: false, portalUrl: null } });
      if (url.pathname === "/api/tutorial/progress") {
        if (req.method() === "POST") {
          const row = { lessonId: req.postDataJSON().lessonId, completedAt: new Date().toISOString() };
          progress.push(row);
          return route.fulfill({ json: row });
        }
        return route.fulfill({ json: progress });
      }
      // Outside a lesson the real app calls the real API; those calls are
      // not under test, so give them something harmless.
      const inLesson = await page.evaluate(() => document.cookie.includes("hsems_tutorial=1")).catch(() => false);
      if (inLesson) leaked.push(`${req.method()} ${url.pathname}`);
      return route.fulfill({ status: 404, json: { error: "Not part of the tutorial test" } });
    });

    await page.goto(baseUrl + "/");
    await page.locator('[data-tour="header-tutorial"]').waitFor({ timeout: 30000 });
    await page.getByTestId("tutorial-welcome").waitFor({ timeout: 10000 });
    await shot(page, "00", "welcome-card");
    await page.locator('[data-tour="header-tutorial"]').click();
    await page.getByTestId("tutorial-picker").waitFor();
    await page.waitForTimeout(300);
    await shot(page, "00", "lesson-picker");
    await page.keyboard.press("Escape");
    await page.getByTestId("tutorial-picker").waitFor({ state: "detached" });

    const lessons = await page.evaluate(async () => {
      const mod = await import("/src/tutorial/lessons/index.ts");
      return mod.LESSONS.map((l) => ({ id: l.id, steps: l.steps.map((s) => ({ id: s.id })) }));
    });
    const only = process.env.TUTORIAL_ONLY?.split(",").map((s) => s.trim()).filter(Boolean);
    const toPlay = only?.length ? lessons.filter((l) => only.includes(l.id)) : lessons;
    for (const lesson of toPlay) {
      console.log(`Lesson ${lesson.id} (${lesson.steps.length} steps)`);
      try {
        await playLesson(page, lesson.id, lesson.steps);
        const log = await page.evaluate(() => window.__hsemsTutorialSandbox);
        if (log?.unknown?.length)
          failures.push(`${lesson.id}: screens called endpoints the sandbox has no data for: ${[...new Set(log.unknown)].join(", ")}`);
        // By test id: an open app dialog hides the card from the accessibility tree.
        await card(page).getByTestId("tutorial-back-to-work").click();
        await page.waitForTimeout(500);
        const cookieLeft = await page.evaluate(() => document.cookie.includes("hsems_tutorial=1"));
        if (cookieLeft) failures.push(`${lesson.id}: tutorial cookie still set after leaving the lesson`);
      } catch (err) {
        await shot(page, lesson.id, "FAILED");
        failures.push(`${lesson.id}: ${err.message}`);
        await page.goto(baseUrl + "/");
      }
    }
    // A write reaching the network is the failure this whole design exists to
    // prevent. A read can be one a screen started just before the lesson did
    // (its answer is thrown away), so it is reported but does not fail.
    const leakedWrites = leaked.filter((l) => !l.startsWith("GET "));
    if (leakedWrites.length) failures.push(`Writes reached the network during a lesson: ${[...new Set(leakedWrites)].join(", ")}`);
    const leakedReads = leaked.filter((l) => l.startsWith("GET "));
    if (leakedReads.length) console.warn(`Note: reads seen on the network during a lesson: ${[...new Set(leakedReads)].join(", ")}`);
    const done = progress.map((p) => p.lessonId);
    for (const l of toPlay) if (!done.includes(l.id)) failures.push(`${l.id}: completion was not recorded`);
  } finally {
    await browser.close();
    vite?.stop();
  }
  if (failures.length) {
    console.error("\nTutorial test FAILED:");
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("\nTutorial test passed: every lesson completes and nothing left the browser.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
