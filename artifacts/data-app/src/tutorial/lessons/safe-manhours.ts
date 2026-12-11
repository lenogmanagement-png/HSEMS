import type { Lesson } from "../types";
import { dialogText, localToday, norm, rules, t, tabSelected } from "./helpers";

const SITE = "manhours.siteId";
const PROJECT = "manhours.projectId";

const thisMonth = () => new Date().getMonth() + 1;
const firstOfMonth = () => `${localToday().slice(0, 8)}01`;

/**
 * HSE Admin set up, in the order it has to happen: register a site, register
 * a project, then attach the project to its site on the Safe Manhours grid and
 * key in its first month.
 */
export const safeManhoursLesson: Lesson = {
  id: "safe-manhours",
  module: "hse_admin",
  title: t("Sites, projects and safe manhours", "Tapak, projek dan safe manhours"),
  summary: t(
    "Register a site and a project, attach them on the Safe Manhours grid, and key in a month's manhours.",
    "Daftar tapak dan projek, sambungkan di grid Safe Manhours, dan masukkan manhours sebulan.",
  ),
  minutes: 8,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("Set up comes first", "Persediaan dahulu"),
      body: t(
        "Safe manhours feed the dashboard's safe hours and rates. Every figure belongs to a contract or project, and every project to a registered site. You will set up a new yard from scratch, in that order.",
        "Safe manhours menyuap jam selamat dan kadar di papan pemuka. Setiap angka milik satu kontrak atau projek, dan setiap projek milik satu tapak berdaftar. Anda akan menyediakan satu limbungan baharu dari awal, mengikut susunan itu.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-locations",
      title: t("Open the Location Register", "Buka Location Register"),
      body: t("Open HSE Admin in the sidebar, then Location Register.", "Buka HSE Admin di bar sisi, kemudian Location Register."),
      target: ['[data-tour="nav:/hse/locations"]', '[data-tour="nav-group:HSE Admin"]'],
      check: { kind: "route", path: /^\/hse\/locations\/?$/ },
    },
    {
      id: "new-site",
      title: t("Register a site", "Daftar tapak"),
      body: t("Click Register site.", "Klik Register site."),
      target: { selector: "button", text: "Register site" },
      page: "/hse/locations",
      check: { kind: "dom", test: () => /Register a site/.test(dialogText()) },
    },
    {
      id: "save-site",
      title: t("Name the yard", "Namakan limbungan"),
      body: t(
        "Site name: DEMO Kemaman Yard. Short code: DKY. Leave it active, then click Register site.",
        "Nama tapak: DEMO Kemaman Yard. Kod pendek: DKY. Biarkan aktif, kemudian klik Register site.",
      ),
      page: "/hse/locations",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/locations$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [norm(b.name) === "DEMO KEMAMAN YARD", t("Site name should be DEMO Kemaman Yard.", "Nama tapak sepatutnya DEMO Kemaman Yard.")],
            [norm(b.code) === "DKY", t("Short code should be DKY.", "Kod pendek sepatutnya DKY.")],
            [Number(b.active) === 1, t("Leave the site active.", "Biarkan tapak aktif.")],
          );
        },
        onPass: (_req, res, memory) => {
          memory[SITE] = (res as { id: number }).id;
        },
      },
      answer: t("DEMO Kemaman Yard, code DKY, active.", "DEMO Kemaman Yard, kod DKY, aktif."),
    },
    {
      id: "read-unattached",
      title: t("Read the cards", "Baca kad"),
      body: t("How many Unattached Sites does the register show now?", "Berapa banyak Unattached Sites yang ditunjukkan oleh daftar sekarang?"),
      page: "/hse/locations",
      check: {
        kind: "choice",
        options: [t("0", "0"), t("1", "1"), t("3", "3"), t("4", "4")],
        correct: 1,
        why: t(
          "1: the yard is registered, but no contract or project points at it yet. Active Sites only counts sites with something running on them.",
          "1: limbungan telah didaftar, tetapi belum ada kontrak atau projek yang merujuknya. Active Sites hanya mengira tapak yang ada kerja berjalan.",
        ),
      },
      answer: t("1, DEMO Kemaman Yard itself.", "1, DEMO Kemaman Yard sendiri."),
    },
    {
      id: "open-projects",
      title: t("Open the External Project Register", "Buka External Project Register"),
      body: t(
        "Work with no Contract Management record is registered here. Click External Project Register in the HSE Admin group.",
        "Kerja tanpa rekod Contract Management didaftarkan di sini. Klik External Project Register dalam kumpulan HSE Admin.",
      ),
      target: ['[data-tour="nav:/hse/external-projects"]', '[data-tour="nav-group:HSE Admin"]'],
      check: { kind: "route", path: /^\/hse\/external-projects\/?$/ },
    },
    {
      id: "new-project",
      title: t("Register a project", "Daftar projek"),
      body: t("Click Register project.", "Klik Register project."),
      target: { selector: "button", text: "Register project" },
      page: "/hse/external-projects",
      check: { kind: "dom", test: () => /Project Description/.test(dialogText()) },
    },
    {
      id: "save-project",
      title: t("Describe the project", "Terangkan projek"),
      body: t(
        "Project Description: DEMO Yard Fabrication. Plant: DKY. Client: Demo Petrochem Sdn Bhd. Project Reference: CTR-DEMO-0005. Status Ongoing. Contract Start Date: the first day of this month. Contract End Date: any date next year. Then click Register project.",
        "Project Description: DEMO Yard Fabrication. Plant: DKY. Client: Demo Petrochem Sdn Bhd. Project Reference: CTR-DEMO-0005. Status Ongoing. Contract Start Date: hari pertama bulan ini. Contract End Date: mana-mana tarikh tahun depan. Kemudian klik Register project.",
      ),
      page: "/hse/external-projects",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/external-projects$/,
        validate: (req) => {
          const b = req.body ?? {};
          const nextYear = String(new Date().getFullYear() + 1);
          return rules(
            [norm(b.name) === "DEMO YARD FABRICATION", t("Project Description should be DEMO Yard Fabrication.", "Project Description sepatutnya DEMO Yard Fabrication.")],
            [norm(b.plant) === "DKY", t("Plant should be DKY.", "Plant sepatutnya DKY.")],
            [norm(b.client).includes("DEMO PETROCHEM"), t("Client should be Demo Petrochem Sdn Bhd.", "Pelanggan sepatutnya Demo Petrochem Sdn Bhd.")],
            [norm(b.projectReference) === "CTR-DEMO-0005", t("Project Reference should be CTR-DEMO-0005.", "Project Reference sepatutnya CTR-DEMO-0005.")],
            [b.projectStatus === "ongoing", t("Status should be Ongoing.", "Status sepatutnya Ongoing.")],
            [b.contractStartDate === firstOfMonth(), t("The start date should be the first day of this month.", "Tarikh mula sepatutnya hari pertama bulan ini.")],
            [String(b.contractEndDate ?? "").startsWith(nextYear), t("The end date should be next year.", "Tarikh tamat sepatutnya tahun depan.")],
          );
        },
        onPass: (_req, res, memory) => {
          memory[PROJECT] = (res as { id: number }).id;
        },
      },
      answer: t(
        "DEMO Yard Fabrication, plant DKY, Demo Petrochem Sdn Bhd, CTR-DEMO-0005, Ongoing, starting the first of this month and ending next year.",
        "DEMO Yard Fabrication, plant DKY, Demo Petrochem Sdn Bhd, CTR-DEMO-0005, Ongoing, bermula hari pertama bulan ini dan tamat tahun depan.",
      ),
    },
    {
      id: "open-grid",
      title: t("Open the Manhour Grid", "Buka Manhour Grid"),
      body: t(
        "Click Safe Manhours in the HSE Admin group, then the Manhour Grid tab.",
        "Klik Safe Manhours dalam kumpulan HSE Admin, kemudian tab Manhour Grid.",
      ),
      target: [
        { selector: '[role="tab"]', text: "Manhour Grid" },
        '[data-tour="nav:/hse/safe-manhours"]',
        '[data-tour="nav-group:HSE Admin"]',
      ],
      check: { kind: "dom", test: () => tabSelected("Manhour Grid") },
    },
    {
      id: "attach-site",
      title: t("Attach the site", "Sambungkan tapak"),
      body: t(
        "Your project now has its own rows on the grid. In its Location Site column, choose DEMO Kemaman Yard. It saves as soon as you pick it.",
        "Projek anda kini mempunyai baris sendiri di grid. Dalam lajur Location Site, pilih DEMO Kemaman Yard. Ia disimpan sebaik sahaja anda memilihnya.",
      ),
      target: (memory) => `[data-tour="manhour-row:p${memory[PROJECT]}:full_time"] [data-tour="manhour-location-site"]`,
      page: "/hse/safe-manhours",
      check: {
        kind: "request",
        method: "PATCH",
        path: /^\/api\/hse\/safe-manhours\/projects$/,
        when: (req) => req.body != null && "locationId" in req.body,
        validate: (req, memory) =>
          rules(
            [Number(req.body?.projectId) === memory[PROJECT], t("That is a different row. Use DEMO Yard Fabrication.", "Itu baris lain. Gunakan DEMO Yard Fabrication.")],
            [Number(req.body?.locationId) === memory[SITE], t("Choose DEMO Kemaman Yard.", "Pilih DEMO Kemaman Yard.")],
          ),
      },
      hint: t(
        "Scroll down the grid to DEMO Yard Fabrication. The Location Site list shows Not set.",
        "Tatal ke bawah grid ke DEMO Yard Fabrication. Senarai Location Site menunjukkan Not set.",
      ),
    },
    {
      id: "key-in",
      title: t("Key in this month", "Masukkan bulan ini"),
      body: t(
        "Contract workers on the yard have done 1,200 manhours so far this month. On the project's Contract line, type 1200 in this month's column, then click anywhere outside the box to save it.",
        "Pekerja kontrak di limbungan telah membuat 1,200 manhours setakat bulan ini. Pada baris Contract projek, taip 1200 dalam lajur bulan ini, kemudian klik di mana-mana luar kotak untuk menyimpannya.",
      ),
      target: (memory) =>
        `[data-tour="manhour-row:p${memory[PROJECT]}:contract"] [data-tour="manhour-cell:${thisMonth()}:contract"]`,
      page: "/hse/safe-manhours",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/safe-manhours$/,
        validate: (req, memory) => {
          const b = req.body ?? {};
          return rules(
            [Number(b.projectId) === memory[PROJECT], t("That is a different project. Use DEMO Yard Fabrication.", "Itu projek lain. Gunakan DEMO Yard Fabrication.")],
            [b.workforceType === "contract", t("Use the Contract line, not Internal or Freelance.", "Gunakan baris Contract, bukan Internal atau Freelance.")],
            [
              Number(b.month) === thisMonth() && Number(b.year) === new Date().getFullYear(),
              t("Use this month's column.", "Gunakan lajur bulan ini."),
            ],
            [Number(b.manhours) === 1200, t("The figure is 1200.", "Angkanya ialah 1200.")],
          );
        },
      },
      hint: t(
        "Months run left to right; scroll the grid sideways. Only months inside the contract term take a figure.",
        "Bulan bergerak dari kiri ke kanan; tatal grid ke tepi. Hanya bulan dalam tempoh kontrak boleh diisi.",
      ),
    },
    {
      id: "read-attached",
      title: t("Check the register", "Semak daftar"),
      body: t(
        "Open the Location Register again. How many Unattached Sites does it show now?",
        "Buka Location Register sekali lagi. Berapa banyak Unattached Sites yang ditunjukkan sekarang?",
      ),
      target: '[data-tour="nav:/hse/locations"]',
      check: {
        kind: "choice",
        options: [t("0", "0"), t("1", "1"), t("2", "2")],
        correct: 0,
        why: t(
          "0: DEMO Yard Fabrication now points at the yard, so it shows 1 attached and 1 running.",
          "0: DEMO Yard Fabrication kini merujuk limbungan, jadi ia menunjukkan 1 attached dan 1 running.",
        ),
      },
      answer: t("0.", "0."),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "Key in each month as the figures come in, or use Key in a year to fill twelve months at once. Contracts from Contract Management appear on the grid by themselves. Press Next to finish.",
        "Masukkan setiap bulan apabila angka diterima, atau gunakan Key in a year untuk mengisi dua belas bulan sekali gus. Kontrak daripada Contract Management muncul di grid dengan sendiri. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
