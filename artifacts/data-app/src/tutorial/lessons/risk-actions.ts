import type { Lesson } from "../types";
import { dialogText, norm, rules, t } from "./helpers";

const MUARA_ID = 900003;
// "Replace damaged grating at Tank Farm" in the dummy data.
const GRATING_ACTION_ID = 900002;

/**
 * Risk Assessment and Open Action Items: adds a HIRARC entry and reads the
 * band HSEMS gives it, then moves an action item along.
 */
export const riskActionsLesson: Lesson = {
  id: "risk-actions",
  module: "risk",
  title: t("Risk assessment and open action items", "Penilaian risiko dan item tindakan terbuka"),
  summary: t(
    "Add a HIRARC assessment, read its risk band, and update an action item's status.",
    "Tambah penilaian HIRARC, baca jalur risikonya, dan kemas kini status item tindakan.",
  ),
  minutes: 6,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("Risks and actions", "Risiko dan tindakan"),
      body: t(
        "HIRARC and JHSA assessments live in one Risk Register. HSEMS multiplies likelihood by severity and gives each risk a band. Actions from inspections, BOC and meetings are tracked in Open Action Item.",
        "Penilaian HIRARC dan JHSA berada dalam satu Daftar Risiko. HSEMS mendarab kebarangkalian dengan keterukan dan memberi setiap risiko satu jalur. Tindakan daripada pemeriksaan, BOC dan mesyuarat dijejak dalam Open Action Item.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-hirarc",
      title: t("Open HIRARC", "Buka HIRARC"),
      body: t("Open Risk Assessment in the sidebar, then HIRARC.", "Buka Risk Assessment di bar sisi, kemudian HIRARC."),
      target: ['[data-tour="nav:/hse/hirarc"]', '[data-tour="nav-group:Risk Assessment"]'],
      check: { kind: "route", path: /^\/hse\/hirarc\/?$/ },
    },
    {
      id: "new-hirarc",
      title: t("Add an assessment", "Tambah penilaian"),
      body: t("Click Add HIRARC.", "Klik Add HIRARC."),
      target: { selector: "button", text: "Add HIRARC" },
      page: "/hse/hirarc",
      check: { kind: "dom", test: () => /Reference/.test(dialogText()) && /Hazard/.test(dialogText()) },
    },
    {
      id: "save-hirarc",
      title: t("Assess hot work on the jetty", "Nilai kerja panas di jeti"),
      body: t(
        "Reference HIRARC-TUT-001, location DEMO Muara Terminal, activity Hot work on jetty, hazard Fire. Likelihood 3, severity 4. Existing controls: Fire watch and extinguisher. Owner: you. Then click Add.",
        "Rujukan HIRARC-TUT-001, lokasi DEMO Muara Terminal, aktiviti Hot work on jetty, bahaya Fire. Kebarangkalian 3, keterukan 4. Kawalan sedia ada: Fire watch and extinguisher. Pemilik: anda. Kemudian klik Add.",
      ),
      page: "/hse/hirarc",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/risks$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [norm(b.ref) === "HIRARC-TUT-001", t("Reference should be HIRARC-TUT-001.", "Rujukan sepatutnya HIRARC-TUT-001.")],
            [b.assessmentType === "hirarc", t("Assessment type should be HIRARC.", "Jenis penilaian sepatutnya HIRARC.")],
            [Number(b.locationId) === MUARA_ID, t("Location should be DEMO Muara Terminal.", "Lokasi sepatutnya DEMO Muara Terminal.")],
            [norm(b.activity).includes("HOT WORK"), t("Activity should be Hot work on jetty.", "Aktiviti sepatutnya Hot work on jetty.")],
            [norm(b.hazard).includes("FIRE"), t("Hazard should be Fire.", "Bahaya sepatutnya Fire.")],
            [Number(b.likelihood) === 3, t("Likelihood should be 3.", "Kebarangkalian sepatutnya 3.")],
            [Number(b.severity) === 4, t("Severity should be 4.", "Keterukan sepatutnya 4.")],
            [norm(b.existingControls).includes("FIRE WATCH"), t("Existing controls should mention the fire watch.", "Kawalan sedia ada perlu menyebut fire watch.")],
          );
        },
      },
      answer: t(
        "HIRARC-TUT-001, DEMO Muara Terminal, Hot work on jetty, Fire, likelihood 3, severity 4, existing controls Fire watch and extinguisher.",
        "HIRARC-TUT-001, DEMO Muara Terminal, Hot work on jetty, Fire, kebarangkalian 3, keterukan 4, kawalan sedia ada Fire watch and extinguisher.",
      ),
    },
    {
      id: "read-band",
      title: t("Read the band", "Baca jalur"),
      body: t(
        "Find HIRARC-TUT-001 in the register. Which band did HSEMS give it?",
        "Cari HIRARC-TUT-001 dalam daftar. Jalur apakah yang diberikan oleh HSEMS?",
      ),
      page: "/hse/hirarc",
      check: {
        kind: "choice",
        options: [t("Low", "Low"), t("Medium", "Medium"), t("High", "High"), t("Critical", "Critical")],
        correct: 2,
        why: t(
          "3 x 4 = 12. Scores from 10 to 19 are High; 20 and above are Critical.",
          "3 x 4 = 12. Skor dari 10 hingga 19 ialah High; 20 ke atas ialah Critical.",
        ),
      },
      answer: t("High: 3 x 4 = 12.", "High: 3 x 4 = 12."),
    },
    {
      id: "open-actions",
      title: t("Open the action list", "Buka senarai tindakan"),
      body: t("Click Open Action Item in the sidebar.", "Klik Open Action Item di bar sisi."),
      target: '[data-tour="nav:/hse/open-action-items"]',
      check: { kind: "route", path: /^\/hse\/open-action-items\/?$/ },
    },
    {
      id: "update-status",
      title: t("Move an action along", "Gerakkan tindakan ke hadapan"),
      body: t(
        "The new grating for the Tank Farm has been ordered. On the row Replace damaged grating at Tank Farm, change the status from Delayed to In Progress. Changes in this table save as soon as you pick them.",
        "Jeriji baharu untuk Tank Farm telah dipesan. Pada baris Replace damaged grating at Tank Farm, tukar status dari Delayed kepada In Progress. Perubahan dalam jadual ini disimpan sebaik sahaja anda memilihnya.",
      ),
      target: { selector: "tr", text: "Replace damaged grating", then: '[role="combobox"]' },
      page: "/hse/open-action-items",
      check: {
        kind: "request",
        method: "PATCH",
        path: /^\/api\/hse\/open-action-items\/\d+$/,
        when: (req) => req.body != null && "currentStatus" in req.body,
        validate: (req) =>
          rules(
            [req.path.endsWith(`/${GRATING_ACTION_ID}`), t("That is a different action. Change the damaged grating one.", "Itu tindakan lain. Tukar tindakan jeriji rosak.")],
            [req.body?.currentStatus === "in_progress", t("Choose In Progress.", "Pilih In Progress.")],
          ),
      },
      hint: t(
        "The status is the coloured pill in the row; click it to open the list.",
        "Status ialah label berwarna dalam baris; klik untuk membuka senarai.",
      ),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "Action items raised from an inspection or a BOC record land in this list by themselves, with their source shown. Keep the status true and the dashboard's open and overdue action counts stay right. Press Next to finish.",
        "Item tindakan daripada pemeriksaan atau rekod BOC masuk ke senarai ini dengan sendiri, dengan sumbernya ditunjukkan. Pastikan status tepat dan kiraan tindakan terbuka dan lewat di papan pemuka kekal betul. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
