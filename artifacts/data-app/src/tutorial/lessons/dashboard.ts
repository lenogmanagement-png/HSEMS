import type { Lesson } from "../types";
import { t, tabSelected } from "./helpers";

// DEMO Bukit Refinery in the dummy data (scripts/tutorial-capture/seed.sql).
const BUKIT_ID = "900002";

/**
 * The HSE Dashboard: reading the headline figures, narrowing them to one
 * site, and finding the breakdowns behind them. Read only, so every check is
 * a question about what is on screen or a filter the screen asks for.
 */
export const dashboardLesson: Lesson = {
  id: "dashboard",
  module: "dashboard",
  title: t("Reading the HSE Dashboard", "Membaca HSE Dashboard"),
  summary: t(
    "Headline figures, filtering by site, the report tabs and exporting a PDF.",
    "Angka utama, menapis mengikut tapak, tab laporan dan mengeksport PDF.",
  ),
  minutes: 5,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("Everything in one place", "Semua di satu tempat"),
      body: t(
        "Every figure on the dashboard is worked out from the registers: safe manhours, incidents, UAUC, inspections and training. Nothing here is typed in, so correcting a register corrects the dashboard.",
        "Setiap angka di papan pemuka dikira daripada daftar: jam kerja selamat, insiden, UAUC, pemeriksaan dan latihan. Tiada apa yang ditaip di sini, jadi membetulkan daftar akan membetulkan papan pemuka.",
      ),
      check: { kind: "next" },
    },
    {
      id: "read-headline",
      title: t("Read a headline figure", "Baca angka utama"),
      body: t(
        "Look at the cards across the top. How many safe hours have been recorded in total?",
        "Lihat kad di bahagian atas. Berapa banyak jam selamat yang telah direkodkan secara keseluruhan?",
      ),
      page: "/hse/dashboard",
      check: {
        kind: "choice",
        options: [t("344", "344"), t("473,073", "473,073"), t("7", "7"), t("2", "2")],
        correct: 1,
        why: t(
          "344 is the safe days count. Look at the Total Safe Hours card.",
          "344 ialah bilangan hari selamat. Lihat kad Total Safe Hours.",
        ),
      },
      answer: t("473,073, on the Total Safe Hours card.", "473,073, pada kad Total Safe Hours."),
    },
    {
      id: "filter-site",
      title: t("Narrow it to one site", "Hadkan kepada satu tapak"),
      body: t(
        "Open the Location filter and tick only DEMO Bukit Refinery. Every figure on the page follows the filter.",
        "Buka penapis Location dan tandakan DEMO Bukit Refinery sahaja. Setiap angka di halaman mengikut penapis.",
      ),
      target: { selector: "button", text: "Location:" },
      page: "/hse/dashboard",
      check: {
        kind: "request",
        method: "GET",
        path: /^\/api\/hse\/dashboard$/,
        when: (req) => req.query.has("locationId"),
        validate: (req) => {
          const ids = (req.query.get("locationId") ?? "").split(",");
          return ids.length === 1 && ids[0] === BUKIT_ID
            ? []
            : [t("Tick DEMO Bukit Refinery only, and untick any other site.", "Tandakan DEMO Bukit Refinery sahaja, dan nyahtanda tapak lain.")];
        },
      },
    },
    {
      id: "read-filtered",
      title: t("Read it again", "Baca semula"),
      body: t(
        "Close the filter list. Total Safe Hours does not change: it is the running total since records began and ignores filters on purpose. The HSE Safety Index box on the right follows the filter. How many total manhours does it show for DEMO Bukit Refinery?",
        "Tutup senarai penapis. Total Safe Hours tidak berubah: ia ialah jumlah terkumpul sejak rekod bermula dan sengaja mengabaikan penapis. Kotak HSE Safety Index di sebelah kanan mengikut penapis. Berapa jumlah jam kerja yang ditunjukkan untuk DEMO Bukit Refinery?",
      ),
      page: "/hse/dashboard",
      check: {
        kind: "choice",
        options: [t("473,073", "473,073"), t("255,112", "255,112"), t("136,466", "136,466"), t("81,495", "81,495")],
        correct: 2,
        why: t(
          "Read Total Manhours inside the HSE Safety Index box, not the Total Safe Hours card.",
          "Baca Total Manhours di dalam kotak HSE Safety Index, bukan kad Total Safe Hours.",
        ),
      },
      answer: t("136,466, under Total Manhours in the HSE Safety Index box.", "136,466, di bawah Total Manhours dalam kotak HSE Safety Index."),
    },
    {
      id: "reset",
      title: t("Back to every site", "Kembali ke semua tapak"),
      body: t(
        "Click Reset at the right of the filter bar to clear every filter.",
        "Klik Reset di sebelah kanan bar penapis untuk mengosongkan semua penapis.",
      ),
      target: { selector: "button", text: "Reset" },
      page: "/hse/dashboard",
      check: {
        kind: "request",
        method: "GET",
        path: /^\/api\/hse\/dashboard$/,
        when: (req) => !req.query.has("locationId") && !req.query.has("year") && !req.query.has("projectId"),
      },
    },
    {
      id: "tab-manhour",
      title: t("Open a report tab", "Buka tab laporan"),
      body: t(
        "The tabs under the filters each give one area in detail. Click Safe Manhour.",
        "Tab di bawah penapis masing-masing memberikan satu bidang secara terperinci. Klik Safe Manhour.",
      ),
      target: { selector: '[role="tab"]', text: "Safe Manhour" },
      page: "/hse/dashboard",
      check: { kind: "dom", test: () => tabSelected("Safe Manhour") },
    },
    {
      id: "read-sites",
      title: t("Compare the sites", "Bandingkan tapak"),
      body: t("Which site has logged the most manhours?", "Tapak manakah yang telah merekodkan jam kerja paling banyak?"),
      page: "/hse/dashboard",
      check: {
        kind: "choice",
        options: [t("DEMO Teluk Plant", "DEMO Teluk Plant"), t("DEMO Bukit Refinery", "DEMO Bukit Refinery"), t("DEMO Muara Terminal", "DEMO Muara Terminal")],
        correct: 0,
        why: t("Look at the manhours by location chart or its Table view.", "Lihat carta jam kerja mengikut lokasi atau paparan Table."),
      },
      answer: t("DEMO Teluk Plant, with about 255,000 manhours.", "DEMO Teluk Plant, dengan kira-kira 255,000 jam kerja."),
    },
    {
      id: "export",
      title: t("Share it", "Kongsi"),
      body: t(
        "Export PDF at the top right saves the dashboard as it is filtered, for a client report or a meeting. You do not need to press it now. Press Next.",
        "Export PDF di kanan atas menyimpan papan pemuka seperti yang ditapis, untuk laporan pelanggan atau mesyuarat. Anda tidak perlu menekannya sekarang. Tekan Seterusnya.",
      ),
      target: { selector: "button", text: "Export PDF" },
      check: { kind: "next" },
    },
  ],
};
