import type { Lesson } from "../types";
import { dialogText, localToday, norm, rules, t } from "./helpers";

const NEW_BATCH = "sw.batchId";

/** Whole days between a YYYY-MM-DD date and today, either way. */
function daysAway(date: unknown): number {
  if (typeof date !== "string" || !date) return NaN;
  return Math.abs(Math.round((Date.parse(date) - Date.parse(localToday())) / 86_400_000));
}

/**
 * Scheduled Waste: reads the 180 day storage limit on the dashboard, logs a
 * new batch in the Inventory Logbook, and clears its eSWIS notification.
 */
export const scheduledWasteLesson: Lesson = {
  id: "scheduled-waste",
  module: "scheduled_waste",
  title: t("Scheduled waste storage and eSWIS", "Penyimpanan buangan terjadual dan eSWIS"),
  summary: t(
    "Spot a batch over its storage limit, log a new batch, and record its eSWIS notification.",
    "Kenal pasti kelompok yang melebihi had simpanan, log kelompok baharu, dan rekod pemberitahuan eSWIS.",
  ),
  minutes: 6,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("The two clocks", "Dua jam"),
      body: t(
        "Scheduled waste may stay on site for 180 days at most, and no more than 20 MT in total. Each new batch must also be notified in eSWIS within 30 days of its first generation. HSEMS counts both from the dates you log.",
        "Buangan terjadual boleh disimpan di tapak paling lama 180 hari, dan tidak lebih 20 MT keseluruhannya. Setiap kelompok baharu juga mesti dimaklumkan dalam eSWIS dalam 30 hari dari penjanaan pertama. HSEMS mengira kedua-duanya daripada tarikh yang anda log.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-dashboard",
      title: t("Open the waste dashboard", "Buka papan pemuka buangan"),
      body: t(
        "Open Scheduled Waste in the sidebar, then Scheduled Waste Dashboard.",
        "Buka Scheduled Waste di bar sisi, kemudian Scheduled Waste Dashboard.",
      ),
      target: ['[data-tour="nav:/hse/sw/dashboard"]', '[data-tour="nav-group:Scheduled Waste"]'],
      check: { kind: "route", path: /^\/hse\/sw\/dashboard\/?$/ },
    },
    {
      id: "read-over",
      title: t("Find the problem batch", "Cari kelompok bermasalah"),
      body: t(
        "Look at Storage Age / 180-Day Tracker. Which batch has been stored longer than 180 days?",
        "Lihat Storage Age / 180-Day Tracker. Kelompok manakah yang telah disimpan lebih 180 hari?",
      ),
      page: "/hse/sw/dashboard",
      check: {
        kind: "choice",
        options: [
          t("SW409 contaminated rags", "SW409 kain buruk tercemar"),
          t("SW410 oily filters", "SW410 penapis berminyak"),
          t("SW305 spent lubricating oil", "SW305 minyak pelincir terpakai"),
        ],
        correct: 1,
        why: t(
          "SW410 was first generated on 5 June, so it is past 180 days and must be collected now. SW305 has already gone to the facility, so its clock stopped.",
          "SW410 mula dijana pada 5 Jun, jadi ia telah melebihi 180 hari dan mesti dikutip sekarang. SW305 telah dihantar ke fasiliti, jadi jamnya berhenti.",
        ),
      },
      answer: t("SW410 oily filters.", "SW410 penapis berminyak."),
    },
    {
      id: "open-inventory",
      title: t("Open the logbook", "Buka buku log"),
      body: t("Click Inventory Logbook in the Scheduled Waste group.", "Klik Inventory Logbook dalam kumpulan Scheduled Waste."),
      target: ['[data-tour="nav:/hse/sw/inventory"]', '[data-tour="nav-group:Scheduled Waste"]'],
      check: { kind: "route", path: /^\/hse\/sw\/inventory\/?$/ },
    },
    {
      id: "new-batch",
      title: t("Log a new batch", "Log kelompok baharu"),
      body: t("Click Add batch.", "Klik Add batch."),
      target: { selector: "button", text: "Add batch" },
      page: "/hse/sw/inventory",
      check: { kind: "dom", test: () => /Add batch/.test(dialogText()) && /SW code/.test(dialogText()) },
    },
    {
      id: "save-batch",
      title: t("Describe the drum", "Terangkan dram"),
      body: t(
        "Today a drum of spent hydraulic oil was started at the workshop. SW code SW306, waste description Spent hydraulic oil, container ref DRM-DEMO-03, container type 200 L steel drum, 1 container, quantity 180 kg. First generation date today, status In storage. It is not in eSWIS yet, so leave eSWIS notified on blank. Then click Add batch.",
        "Hari ini satu dram minyak hidraulik terpakai dimulakan di bengkel. Kod SW SW306, keterangan Spent hydraulic oil, rujukan bekas DRM-DEMO-03, jenis bekas 200 L steel drum, 1 bekas, kuantiti 180 kg. Tarikh penjanaan pertama hari ini, status In storage. Ia belum dalam eSWIS, jadi biarkan eSWIS notified on kosong. Kemudian klik Add batch.",
      ),
      page: "/hse/sw/inventory",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/sw\/inventory$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [norm(b.swCode) === "SW306", t("SW code should be SW306.", "Kod SW sepatutnya SW306.")],
            [norm(b.wasteName).includes("HYDRAULIC"), t("Waste description should be Spent hydraulic oil.", "Keterangan sepatutnya Spent hydraulic oil.")],
            [norm(b.containerRef) === "DRM-DEMO-03", t("Container ref should be DRM-DEMO-03.", "Rujukan bekas sepatutnya DRM-DEMO-03.")],
            [Number(b.quantityKg) === 180, t("Quantity should be 180 kg.", "Kuantiti sepatutnya 180 kg.")],
            [daysAway(b.generationDate) <= 1, t("First generation date should be today.", "Tarikh penjanaan pertama sepatutnya hari ini.")],
            [b.status === "in_storage", t("Status should be In storage.", "Status sepatutnya In storage.")],
            [!b.eswisNotifiedDate, t("Leave eSWIS notified on blank for now.", "Biarkan eSWIS notified on kosong buat masa ini.")],
          );
        },
        onPass: (_req, res, memory) => {
          memory[NEW_BATCH] = (res as { id: number }).id;
        },
      },
      answer: t(
        "SW306, Spent hydraulic oil, DRM-DEMO-03, 200 L steel drum, 1, 180 kg, today, In storage, eSWIS blank.",
        "SW306, Spent hydraulic oil, DRM-DEMO-03, 200 L steel drum, 1, 180 kg, hari ini, In storage, eSWIS kosong.",
      ),
    },
    {
      id: "read-eswis",
      title: t("Read the eSWIS column", "Baca lajur eSWIS"),
      body: t("What does the eSWIS column show for SW306?", "Apakah yang ditunjukkan oleh lajur eSWIS untuk SW306?"),
      page: "/hse/sw/inventory",
      check: {
        kind: "choice",
        options: [t("Updated", "Updated"), t("Due", "Due"), t("Overdue", "Overdue")],
        correct: 1,
        why: t(
          "Due: it has not been notified yet and is inside its 30 days. Leave it past 30 days and it turns Overdue, and the dashboard counts it.",
          "Due: ia belum dimaklumkan dan masih dalam 30 hari. Jika melebihi 30 hari ia menjadi Overdue, dan papan pemuka mengiranya.",
        ),
      },
      answer: t("Due.", "Due."),
    },
    {
      id: "notify",
      title: t("Record the notification", "Rekod pemberitahuan"),
      body: t(
        "You have now notified the drum in eSWIS. Click the pencil on the SW306 row, set eSWIS notified on to today, then click Save changes.",
        "Anda telah memaklumkan dram itu dalam eSWIS. Klik pensel pada baris SW306, tetapkan eSWIS notified on kepada hari ini, kemudian klik Save changes.",
      ),
      target: { selector: "tr", text: "SW306", then: 'button[aria-label="Edit"]' },
      page: "/hse/sw/inventory",
      check: {
        kind: "request",
        method: "PATCH",
        path: /^\/api\/hse\/sw\/inventory\/\d+$/,
        validate: (req, memory) =>
          rules(
            [req.path.endsWith(`/${memory[NEW_BATCH]}`), t("That is a different batch. Edit SW306.", "Itu kelompok lain. Edit SW306.")],
            [req.body?.eswisNotifiedDate === localToday(), t("eSWIS notified on should be today.", "eSWIS notified on sepatutnya hari ini.")],
          ),
      },
      answer: t("Pencil on SW306, eSWIS notified on today, Save changes.", "Pensel pada SW306, eSWIS notified on hari ini, Save changes."),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "SW306 now shows Updated. When the drum is collected, fill in the collection date, transporter, facility and consignment note on the same row; Disposal Record, the contractor register and the inspection checklist sit in the same Scheduled Waste group. Press Next to finish.",
        "SW306 kini menunjukkan Updated. Apabila dram dikutip, isi tarikh kutipan, pengangkut, fasiliti dan nota konsainan pada baris yang sama; Disposal Record, daftar kontraktor dan senarai semak pemeriksaan berada dalam kumpulan Scheduled Waste yang sama. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
