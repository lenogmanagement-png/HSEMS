import type { Lesson } from "../types";
import { dialogText, localToday, norm, rules, t } from "./helpers";

const PIMS = ["ogspValidity", "cidbValidity", "medicalValidity", "eVettingValidity", "safetyBriefingValidity"] as const;

/** Whole days from today to a YYYY-MM-DD date. */
function daysFromToday(date: unknown): number {
  if (typeof date !== "string" || !date) return NaN;
  return Math.round((Date.parse(date) - Date.parse(localToday())) / 86_400_000);
}

/**
 * Manpower Plant Entry Monitoring: registers a worker with his five PIMS
 * dates, one of them close, and reads how HSEMS rates his readiness.
 */
export const manpowerLesson: Lesson = {
  id: "manpower",
  module: "hse_admin",
  title: t("Manpower and PIMS readiness", "Tenaga kerja dan kesediaan PIMS"),
  summary: t(
    "Register a worker for plant entry and read how HSEMS rates his PIMS validity.",
    "Daftar pekerja untuk kemasukan loji dan baca bagaimana HSEMS menilai kesahan PIMS beliau.",
  ),
  minutes: 5,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("Who may enter the plant", "Siapa boleh masuk loji"),
      body: t(
        "Manpower Plant Entry Monitoring is the roster for plant entry. A worker's PIMS validity is the earliest of five dates: OGSP, CIDB, Medical, E-Vetting and Safety Briefing. The cards sort the roster by how soon that date comes.",
        "Manpower Plant Entry Monitoring ialah senarai untuk kemasukan loji. Kesahan PIMS pekerja ialah tarikh terawal daripada lima: OGSP, CIDB, Medical, E-Vetting dan Safety Briefing. Kad menyusun senarai mengikut berapa cepat tarikh itu tiba.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-manpower",
      title: t("Open the roster", "Buka senarai"),
      body: t(
        "Open HSE Admin in the sidebar, then Manpower Entry Monitoring.",
        "Buka HSE Admin di bar sisi, kemudian Manpower Entry Monitoring.",
      ),
      target: ['[data-tour="nav:/hse/manpower"]', '[data-tour="nav-group:HSE Admin"]'],
      check: { kind: "route", path: /^\/hse\/manpower\/?$/ },
    },
    {
      id: "new-person",
      title: t("Register a worker", "Daftar pekerja"),
      body: t("Click Register manpower.", "Klik Register manpower."),
      target: { selector: "button", text: "Register manpower" },
      page: "/hse/manpower",
      check: { kind: "dom", test: () => /PIMS inputs/i.test(dialogText()) },
    },
    {
      id: "save-person",
      title: t("Fill in his dates", "Isi tarikh beliau"),
      body: t(
        "Full name DEMO Worker Dinesh, NRIC 900101-01-0004, phone 010-0000004, position Rigger. OGSP, CIDB, E-Vetting and Safety Briefing validity: 31 December next year. His medical is nearly due: Medical validity two weeks from today. Leave the other certificates blank, then click Register.",
        "Nama penuh DEMO Worker Dinesh, NRIC 900101-01-0004, telefon 010-0000004, jawatan Rigger. Kesahan OGSP, CIDB, E-Vetting dan Safety Briefing: 31 Disember tahun depan. Pemeriksaan perubatannya hampir tamat: Medical validity dua minggu dari hari ini. Biarkan sijil lain kosong, kemudian klik Register.",
      ),
      page: "/hse/manpower",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/manpower$/,
        validate: (req) => {
          const b = req.body ?? {};
          const nextYearEnd = `${new Date().getFullYear() + 1}-12-31`;
          const longOnes = PIMS.filter((f) => f !== "medicalValidity");
          const medical = daysFromToday(b.medicalValidity);
          return rules(
            [norm(b.name).includes("DINESH"), t("Full name is DEMO Worker Dinesh.", "Nama penuh ialah DEMO Worker Dinesh.")],
            [String(b.nric ?? "").trim() === "900101-01-0004", t("NRIC should be 900101-01-0004.", "NRIC sepatutnya 900101-01-0004.")],
            [norm(b.position).includes("RIGGER"), t("Position should be Rigger.", "Jawatan sepatutnya Rigger.")],
            [
              longOnes.every((f) => b[f] === nextYearEnd),
              t(
                "OGSP, CIDB, E-Vetting and Safety Briefing should all be 31 December next year.",
                "OGSP, CIDB, E-Vetting dan Safety Briefing semuanya sepatutnya 31 Disember tahun depan.",
              ),
            ],
            [medical >= 13 && medical <= 15, t("Medical validity should be two weeks from today.", "Medical validity sepatutnya dua minggu dari hari ini.")],
          );
        },
      },
      answer: t(
        "DEMO Worker Dinesh, 900101-01-0004, 010-0000004, Rigger; OGSP, CIDB, E-Vetting and Safety Briefing on 31 December next year; Medical two weeks from today.",
        "DEMO Worker Dinesh, 900101-01-0004, 010-0000004, Rigger; OGSP, CIDB, E-Vetting dan Safety Briefing pada 31 Disember tahun depan; Medical dua minggu dari hari ini.",
      ),
    },
    {
      id: "read-card",
      title: t("Read his readiness", "Baca kesediaan beliau"),
      body: t(
        "Four of his five dates are more than a year away. Which card counts Dinesh?",
        "Empat daripada lima tarikhnya lebih setahun lagi. Kad manakah yang mengira Dinesh?",
      ),
      page: "/hse/manpower",
      check: {
        kind: "choice",
        options: [
          t("Valid", "Valid"),
          t("Expiring in 30 days", "Expiring in 30 days"),
          t("Expiring in 90 days", "Expiring in 90 days"),
          t("Incomplete", "Incomplete"),
        ],
        correct: 1,
        why: t(
          "PIMS validity is the earliest of the five, so his medical in two weeks decides it: Expiring in 30 days. Renewing the medical moves him to Valid.",
          "Kesahan PIMS ialah yang terawal daripada lima, jadi pemeriksaan perubatan dalam dua minggu menentukannya: Expiring in 30 days. Memperbaharui pemeriksaan perubatan memindahkannya ke Valid.",
        ),
      },
      answer: t("Expiring in 30 days.", "Expiring in 30 days."),
    },
    {
      id: "read-incomplete",
      title: t("One more rule", "Satu lagi peraturan"),
      body: t(
        "If you had left his Medical validity blank, where would he be counted?",
        "Jika anda membiarkan Medical validity kosong, di manakah beliau akan dikira?",
      ),
      check: {
        kind: "choice",
        options: [
          t("Valid, from the other four dates", "Valid, daripada empat tarikh lain"),
          t("Incomplete", "Incomplete"),
          t("Expired", "Expired"),
        ],
        correct: 1,
        why: t(
          "PIMS validity needs all five dates. With any one missing there is no validity at all, and the worker shows as Incomplete until it is filled in.",
          "Kesahan PIMS memerlukan kelima-lima tarikh. Jika satu tiada, tiada kesahan langsung, dan pekerja ditunjukkan sebagai Incomplete sehingga ia diisi.",
        ),
      },
      answer: t("Incomplete.", "Incomplete."),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "Manpower Database uses the same form for the wider workforce. It keeps its own list and does not feed the HSE Dashboard; plant entry readiness is read from this roster. Press Next to finish.",
        "Manpower Database menggunakan borang yang sama untuk tenaga kerja yang lebih luas. Ia menyimpan senarainya sendiri dan tidak menyuap HSE Dashboard; kesediaan kemasukan loji dibaca daripada senarai ini. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
