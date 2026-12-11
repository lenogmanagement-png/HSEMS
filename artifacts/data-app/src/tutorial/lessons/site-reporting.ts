import type { Lesson } from "../types";
import { dialogText, localToday, norm, rules, t } from "./helpers";

// "Fire watch absent for 20 minutes" (Hot work, DEMO Teluk Plant) in the dummy data.
const FIRE_WATCH_INSPECTION_ID = 900001;
const EXTINGUISHER_ITEM = "emergency.4";

/**
 * Site Reporting Register: reads the headline cards, records a site
 * inspection through its three page wizard, reads the result HSEMS works out,
 * and closes a case that has been put right.
 */
export const siteReportingLesson: Lesson = {
  id: "site-reporting",
  module: "site_reporting",
  title: t("Site Reporting Register", "Site Reporting Register"),
  summary: t(
    "Record a site inspection, see how HSEMS decides pass or fail, and close a case once it is fixed.",
    "Rekod pemeriksaan tapak, lihat bagaimana HSEMS menentukan lulus atau gagal, dan tutup kes setelah dibetulkan.",
  ),
  minutes: 7,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("Site inspections", "Pemeriksaan tapak"),
      body: t(
        "Every site and PPE inspection lands in the Site Reporting Register. A failed inspection opens a case, and the case stays open until someone closes it.",
        "Setiap pemeriksaan tapak dan PPE masuk ke Site Reporting Register. Pemeriksaan yang gagal membuka satu kes, dan kes itu kekal terbuka sehingga seseorang menutupnya.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-register",
      title: t("Open the register", "Buka daftar"),
      body: t("Open Site Reporting in the sidebar, then Site Reporting Register.", "Buka Site Reporting di bar sisi, kemudian Site Reporting Register."),
      target: ['[data-tour="nav:/hse/inspections"]', '[data-tour="nav-group:Site Reporting"]'],
      check: { kind: "route", path: /^\/hse\/inspections\/?$/ },
    },
    {
      id: "read-overdue",
      title: t("Read the cards", "Baca kad"),
      body: t(
        "The cards above the table count what the filters show. How many open cases are past their corrective action due date?",
        "Kad di atas jadual mengira apa yang ditunjukkan oleh penapis. Berapa banyak kes terbuka yang telah melepasi tarikh akhir tindakan pembetulan?",
      ),
      page: "/hse/inspections",
      check: {
        kind: "choice",
        options: [t("0", "0"), t("1", "1"), t("2", "2"), t("4", "4")],
        correct: 1,
        why: t(
          "Overdue Actions shows 1: the hot work case from 20 November was due on 27 November and is still open.",
          "Overdue Actions menunjukkan 1: kes kerja panas dari 20 November perlu siap pada 27 November dan masih terbuka.",
        ),
      },
      answer: t("1, on the Overdue Actions card.", "1, pada kad Overdue Actions."),
    },
    {
      id: "choose-form",
      title: t("Start a site inspection", "Mula pemeriksaan tapak"),
      body: t(
        "Click Record inspection, then choose Site Inspection.",
        "Klik Record inspection, kemudian pilih Site Inspection.",
      ),
      target: [{ selector: "button", text: "Site Inspection" }, { selector: "button", text: "Record inspection" }],
      page: "/hse/inspections",
      check: { kind: "dom", test: () => /Site Inspection\s*[—-]\s*details/i.test(dialogText()) },
    },
    {
      id: "details",
      title: t("Fill in the details", "Isi butiran"),
      body: t(
        "You are inspecting the turnaround at DEMO Teluk Plant today. Date: today. Time: 0900. Location: DEMO Teluk Plant. Led by: your name. Project Title: DEMO Turnaround Maintenance. Then click Next.",
        "Anda memeriksa kerja turnaround di DEMO Teluk Plant hari ini. Tarikh: hari ini. Masa: 0900. Lokasi: DEMO Teluk Plant. Diketuai oleh: nama anda. Project Title: DEMO Turnaround Maintenance. Kemudian klik Next.",
      ),
      page: "/hse/inspections",
      check: { kind: "dom", test: () => /Site Inspection\s*[—-]\s*worksite checklist/i.test(dialogText()) },
      hint: t(
        "The form will not move on without a date and a Project Title.",
        "Borang tidak akan bergerak tanpa tarikh dan Project Title.",
      ),
    },
    {
      id: "checklist",
      title: t("Mark what you found", "Tandakan apa yang anda temui"),
      body: t(
        "Hot work is running with no fire extinguisher nearby. Under Emergency Response / First Aid, set \"Fire extinguisher available at the work site (Hot work activity)\" to No, with the remark None at hot work area. Leave every other item at Yes. Then click Next.",
        "Kerja panas sedang berjalan tanpa alat pemadam api berdekatan. Di bawah Emergency Response / First Aid, tetapkan \"Fire extinguisher available at the work site (Hot work activity)\" kepada No, dengan catatan None at hot work area. Biarkan item lain pada Yes. Kemudian klik Next.",
      ),
      page: "/hse/inspections",
      check: { kind: "dom", test: () => /Site Inspection\s*[—-]\s*audit findings/i.test(dialogText()) },
    },
    {
      id: "complete",
      title: t("Raise the finding and complete", "Bangkitkan penemuan dan lengkapkan"),
      body: t(
        "Click Add audit finding. Finding: No fire extinguisher at hot work area. Corrective action: Place a 9 kg extinguisher before work resumes. Leave the status Open. Then click Complete form.",
        "Klik Add audit finding. Penemuan: No fire extinguisher at hot work area. Tindakan pembetulan: Place a 9 kg extinguisher before work resumes. Biarkan status Open. Kemudian klik Complete form.",
      ),
      page: "/hse/inspections",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/inspections\/site$/,
        validate: (req) => {
          const b = req.body ?? {};
          const items = (b.items as { itemKey: string; compliance: string; remark?: string | null }[] | undefined) ?? [];
          const noes = items.filter((i) => i.compliance === "no");
          const findings = (b.findings as { finding?: string; correctiveAction?: string; status?: string }[] | undefined) ?? [];
          const f = findings[0];
          return rules(
            [b.inspectionDate === localToday(), t("The date should be today.", "Tarikh sepatutnya hari ini.")],
            [norm(b.location).includes("TELUK"), t("Location should be DEMO Teluk Plant.", "Lokasi sepatutnya DEMO Teluk Plant.")],
            [norm(b.projectTitle).includes("TURNAROUND"), t("Project Title should be DEMO Turnaround Maintenance.", "Project Title sepatutnya DEMO Turnaround Maintenance.")],
            [
              noes.length === 1 && noes[0].itemKey === EXTINGUISHER_ITEM,
              t(
                "Only the fire extinguisher item (Hot work activity) should be No. Go Back to the checklist.",
                "Hanya item alat pemadam api (Hot work activity) yang sepatutnya No. Kembali ke senarai semak.",
              ),
            ],
            [findings.length === 1, t("Add exactly one audit finding.", "Tambah tepat satu penemuan audit.")],
            [!!f && norm(f.finding).includes("EXTINGUISHER"), t("The finding should say there is no fire extinguisher.", "Penemuan perlu menyatakan tiada alat pemadam api.")],
            [!!f && norm(f.correctiveAction).includes("EXTINGUISHER"), t("The corrective action should place an extinguisher.", "Tindakan pembetulan perlu meletakkan alat pemadam api.")],
            [!!f && f.status === "open", t("Leave the finding Open: the extinguisher is not there yet.", "Biarkan penemuan Open: alat pemadam api belum ada.")],
          );
        },
      },
      answer: t(
        "Today, DEMO Teluk Plant, DEMO Turnaround Maintenance; only the hot work fire extinguisher item at No; one Open finding about the missing extinguisher with the corrective action to place one.",
        "Hari ini, DEMO Teluk Plant, DEMO Turnaround Maintenance; hanya item alat pemadam api kerja panas pada No; satu penemuan Open tentang alat pemadam api yang tiada dengan tindakan pembetulan untuk meletakkannya.",
      ),
    },
    {
      id: "read-result",
      title: t("Read the result", "Baca keputusan"),
      body: t(
        "Your inspection is the top row. You did not type a result. What did HSEMS record?",
        "Pemeriksaan anda ialah baris teratas. Anda tidak menaip keputusan. Apakah yang direkodkan oleh HSEMS?",
      ),
      page: "/hse/inspections",
      check: {
        kind: "choice",
        options: [
          t("Pass, no case", "Pass, tiada kes"),
          t("Fail, case open", "Fail, kes terbuka"),
          t("Pass, case open", "Pass, kes terbuka"),
          t("Fail, case closed", "Fail, kes ditutup"),
        ],
        correct: 1,
        why: t(
          "Any checklist item at No, or any finding left Open, makes the inspection Fail, and a failed inspection opens a case.",
          "Mana-mana item senarai semak pada No, atau mana-mana penemuan yang dibiarkan Open, menjadikan pemeriksaan Fail, dan pemeriksaan yang gagal membuka satu kes.",
        ),
      },
      answer: t("Fail, case open.", "Fail, kes terbuka."),
    },
    {
      id: "close-case",
      title: t("Close a case that is fixed", "Tutup kes yang telah dibetulkan"),
      body: t(
        "The old hot work case is put right: a dedicated fire watch is now on every hot work permit. On the row with the finding Fire watch absent for 20 minutes, click Close case (the tick).",
        "Kes kerja panas yang lama telah dibetulkan: fire watch khusus kini ada pada setiap permit kerja panas. Pada baris dengan penemuan Fire watch absent for 20 minutes, klik Close case (tanda semak).",
      ),
      target: { selector: "tr", text: "Fire watch absent", then: 'button[title="Close case"]' },
      page: "/hse/inspections",
      check: {
        kind: "request",
        method: "PATCH",
        path: /^\/api\/hse\/inspections\/\d+\/close$/,
        validate: (req) =>
          rules([
            req.path === `/api/hse/inspections/${FIRE_WATCH_INSPECTION_ID}/close`,
            t(
              "That is a different inspection. Close the one whose finding is Fire watch absent for 20 minutes; reopen the other with the same button.",
              "Itu pemeriksaan lain. Tutup yang penemuannya Fire watch absent for 20 minutes; buka semula yang lain dengan butang yang sama.",
            ),
          ]),
      },
    },
    {
      id: "read-cascade",
      title: t("What else changed?", "Apa lagi yang berubah?"),
      body: t(
        "That inspection had an action item, Fire watch absent during hot work. Open Open Action Item in the sidebar if you want to look. What happened to it?",
        "Pemeriksaan itu mempunyai item tindakan, Fire watch absent during hot work. Buka Open Action Item di bar sisi jika mahu melihat. Apakah yang berlaku kepadanya?",
      ),
      check: {
        kind: "choice",
        options: [
          t("Nothing, it is still open", "Tiada apa, ia masih terbuka"),
          t("It was closed as Complete", "Ia ditutup sebagai Complete"),
          t("It was deleted", "Ia dipadam"),
        ],
        correct: 1,
        why: t(
          "Closing a case also closes the action items raised from it, marked Complete. Reopening the case brings them back.",
          "Menutup kes juga menutup item tindakan yang dibangkitkan daripadanya, ditandakan Complete. Membuka semula kes membawanya kembali.",
        ),
      },
      answer: t("It was closed as Complete.", "Ia ditutup sebagai Complete."),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "PPE inspections work the same way: one checklist per person, and any No fails it. Press Next to finish.",
        "Pemeriksaan PPE berfungsi dengan cara yang sama: satu senarai semak bagi setiap orang, dan mana-mana No menggagalkannya. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
