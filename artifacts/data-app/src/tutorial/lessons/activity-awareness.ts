import type { Lesson } from "../types";
import { dialogText, localToday, norm, rules, t } from "./helpers";

/**
 * Monthly Activity Schedule and HSE Awareness Program Summary: plans an
 * awareness talk, records the program, and sees the plan turn done because
 * the program's own record says so.
 */
export const activityAwarenessLesson: Lesson = {
  id: "activity-awareness",
  module: "site_reporting",
  title: t("Monthly activity plan and awareness programs", "Pelan aktiviti bulanan dan program kesedaran"),
  summary: t(
    "Plan an awareness talk on the calendar, record the program, and see the plan close itself.",
    "Rancang ceramah kesedaran di kalendar, rekod program, dan lihat pelan itu tertutup sendiri.",
  ),
  minutes: 6,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("Plan, then record", "Rancang, kemudian rekod"),
      body: t(
        "The Monthly Activity Schedule is the plan. A toolbox meeting, inspection or awareness program planned here is checked against that module's own records, so nobody ticks it off by hand.",
        "Monthly Activity Schedule ialah pelan. Toolbox meeting, pemeriksaan atau program kesedaran yang dirancang di sini disemak terhadap rekod modul itu sendiri, jadi tiada siapa yang menandanya secara manual.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-schedule",
      title: t("Open the schedule", "Buka jadual"),
      body: t("Open Site Reporting in the sidebar, then Monthly Activity Schedule.", "Buka Site Reporting di bar sisi, kemudian Monthly Activity Schedule."),
      target: ['[data-tour="nav:/hse/weekly-activity"]', '[data-tour="nav-group:Site Reporting"]'],
      check: { kind: "route", path: /^\/hse\/weekly-activity\/?$/ },
    },
    {
      id: "read-rule",
      title: t("How does a plan close?", "Bagaimana pelan ditutup?"),
      body: t(
        "The Hand safety campaign is planned for 16 December as an HSE Awareness Program. What turns it to done and closed?",
        "Hand safety campaign dirancang pada 16 Disember sebagai HSE Awareness Program. Apakah yang menjadikannya done and closed?",
      ),
      page: "/hse/weekly-activity",
      check: {
        kind: "choice",
        options: [
          t("Someone marks it done on this page", "Seseorang menandanya done di halaman ini"),
          t(
            "An awareness program on that date is set to Completed",
            "Program kesedaran pada tarikh itu ditetapkan Completed",
          ),
          t("The date passes", "Tarikhnya berlalu"),
        ],
        correct: 1,
        why: t(
          "Each planned type is read from its own module: a toolbox meeting with attendance closed, an inspection with its case closed, an awareness program marked Completed. Only a Meeting is marked by hand. A date that passes with nothing recorded shows as missed.",
          "Setiap jenis yang dirancang dibaca daripada modulnya sendiri: toolbox meeting dengan kehadiran ditutup, pemeriksaan dengan kes ditutup, program kesedaran ditanda Completed. Hanya Meeting ditanda secara manual. Tarikh yang berlalu tanpa rekod ditunjukkan sebagai missed.",
        ),
      },
      answer: t(
        "An awareness program on that date is set to Completed.",
        "Program kesedaran pada tarikh itu ditetapkan Completed.",
      ),
    },
    {
      id: "new-activity",
      title: t("Plan an activity", "Rancang aktiviti"),
      body: t("Click Add activity.", "Klik Add activity."),
      target: { selector: "button", text: "Add activity" },
      page: "/hse/weekly-activity",
      check: { kind: "dom", test: () => /What activity\?/.test(dialogText()) },
    },
    {
      id: "save-activity",
      title: t("Plan a heat stress talk", "Rancang ceramah tekanan haba"),
      body: t(
        "A heat stress talk at DEMO Muara Terminal today at 1000. Date: today. Time: 1000. Person in charge: your name. Location: DEMO Muara Terminal. Activity: HSE Awareness Program. Then click Add.",
        "Ceramah tekanan haba di DEMO Muara Terminal hari ini pukul 1000. Tarikh: hari ini. Masa: 1000. Orang yang bertanggungjawab: nama anda. Lokasi: DEMO Muara Terminal. Aktiviti: HSE Awareness Program. Kemudian klik Add.",
      ),
      page: "/hse/weekly-activity",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/weekly-activities$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [b.activityDate === localToday(), t("The date should be today.", "Tarikh sepatutnya hari ini.")],
            [b.activityType === "awareness", t("Pick HSE Awareness Program as the activity.", "Pilih HSE Awareness Program sebagai aktiviti.")],
            [norm(b.location).includes("MUARA"), t("Location should be DEMO Muara Terminal.", "Lokasi sepatutnya DEMO Muara Terminal.")],
            [!!String(b.personInCharge ?? "").trim(), t("Fill in the person in charge.", "Isi orang yang bertanggungjawab.")],
          );
        },
      },
      answer: t(
        "Today, 1000, your name, DEMO Muara Terminal, HSE Awareness Program.",
        "Hari ini, 1000, nama anda, DEMO Muara Terminal, HSE Awareness Program.",
      ),
    },
    {
      id: "open-awareness",
      title: t("Record the program", "Rekod program"),
      body: t(
        "The talk has happened. Open HSE Awareness Program Summary in the Site Reporting group.",
        "Ceramah telah berlangsung. Buka HSE Awareness Program Summary dalam kumpulan Site Reporting.",
      ),
      target: ['[data-tour="nav:/hse/awareness"]', '[data-tour="nav-group:Site Reporting"]'],
      check: { kind: "route", path: /^\/hse\/awareness\/?$/ },
    },
    {
      id: "new-program",
      title: t("Add the program", "Tambah program"),
      body: t("Click Add program.", "Klik Add program."),
      target: { selector: "button", text: "Add program" },
      page: "/hse/awareness",
      check: { kind: "dom", test: () => /Program title/.test(dialogText()) },
    },
    {
      id: "save-program",
      title: t("Close it out", "Tutupnya"),
      body: t(
        "Date: today. Time: 1000. Location: DEMO Muara Terminal. Program title: DEMO Heat stress talk. Budget 300, target participants 30, PIC your name. The proposal and the closure report are both Approved, and the program is Completed. Then click Add program.",
        "Tarikh: hari ini. Masa: 1000. Lokasi: DEMO Muara Terminal. Tajuk program: DEMO Heat stress talk. Bajet 300, sasaran peserta 30, PIC nama anda. Cadangan dan laporan penutupan kedua-duanya Approved, dan program Completed. Kemudian klik Add program.",
      ),
      page: "/hse/awareness",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/awareness-programs$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [b.programDate === localToday(), t("The date should be today, the same day as the plan.", "Tarikh sepatutnya hari ini, sama dengan pelan.")],
            [norm(b.location).includes("MUARA"), t("Location should be DEMO Muara Terminal.", "Lokasi sepatutnya DEMO Muara Terminal.")],
            [norm(b.programTitle).includes("HEAT STRESS"), t("Program title should be DEMO Heat stress talk.", "Tajuk program sepatutnya DEMO Heat stress talk.")],
            [Number(b.budgetValue) === 300, t("Budget should be 300.", "Bajet sepatutnya 300.")],
            [Number(b.targetParticipants) === 30, t("Target participants should be 30.", "Sasaran peserta sepatutnya 30.")],
            [b.proposalStatus === "Approved", t("Proposal status should be Approved.", "Status cadangan sepatutnya Approved.")],
            [b.closureReportStatus === "Approved", t("Closure report status should be Approved.", "Status laporan penutupan sepatutnya Approved.")],
            [b.programStatus === "Completed", t("Program status should be Completed.", "Status program sepatutnya Completed.")],
          );
        },
      },
      answer: t(
        "Today, 1000, DEMO Muara Terminal, DEMO Heat stress talk, RM 300, 30 participants, proposal Approved, closure report Approved, status Completed.",
        "Hari ini, 1000, DEMO Muara Terminal, DEMO Heat stress talk, RM 300, 30 peserta, cadangan Approved, laporan penutupan Approved, status Completed.",
      ),
    },
    {
      id: "read-closed",
      title: t("Look at the plan again", "Lihat pelan semula"),
      body: t(
        "Open Monthly Activity Schedule again and find today's heat stress talk. What state does it show now?",
        "Buka Monthly Activity Schedule semula dan cari ceramah tekanan haba hari ini. Apakah keadaannya sekarang?",
      ),
      target: '[data-tour="nav:/hse/weekly-activity"]',
      check: {
        kind: "choice",
        options: [
          t("Not done yet (amber)", "Not done yet (kuning)"),
          t("Done and closed (green)", "Done and closed (hijau)"),
          t("Missed (red)", "Missed (merah)"),
        ],
        correct: 1,
        why: t(
          "The Completed program on the same date closed the plan. Nobody had to touch the schedule.",
          "Program Completed pada tarikh yang sama menutup pelan. Tiada siapa perlu menyentuh jadual.",
        ),
      },
      answer: t("Done and closed (green).", "Done and closed (hijau)."),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "Plan the month here first, then record each activity in its own module. The HSE Dashboard shows the same plan with the same colours. Press Next to finish.",
        "Rancang bulan di sini dahulu, kemudian rekod setiap aktiviti dalam modulnya sendiri. HSE Dashboard menunjukkan pelan yang sama dengan warna yang sama. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
