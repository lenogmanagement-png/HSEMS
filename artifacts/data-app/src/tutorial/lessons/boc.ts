import type { Lesson } from "../types";
import { dialogText, localToday, norm, rules, t } from "./helpers";

const NEW_BOC = "boc.newId";

/**
 * BOC Record: records a behaviour observation and raises an Open Action Item
 * from it, then reads the title HSEMS gives that item.
 */
export const bocLesson: Lesson = {
  id: "boc",
  module: "site_reporting",
  title: t("BOC Record", "BOC Record"),
  summary: t(
    "Record a behaviour observation and raise an action item from it.",
    "Rekod pemerhatian tingkah laku dan bangkitkan item tindakan daripadanya.",
  ),
  minutes: 5,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("Behaviour observations", "Pemerhatian tingkah laku"),
      body: t(
        "A BOC records how one worker behaved, good or bad. Every BOC opens a case; a serious one should also get an Open Action Item so the follow up is tracked.",
        "BOC merekod tingkah laku seorang pekerja, baik atau buruk. Setiap BOC membuka satu kes; yang serius juga patut mendapat Open Action Item supaya susulan dijejak.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-boc",
      title: t("Open BOC Record", "Buka BOC Record"),
      body: t("Open Site Reporting in the sidebar, then BOC Record.", "Buka Site Reporting di bar sisi, kemudian BOC Record."),
      target: ['[data-tour="nav:/hse/boc"]', '[data-tour="nav-group:Site Reporting"]'],
      check: { kind: "route", path: /^\/hse\/boc\/?$/ },
    },
    {
      id: "new-boc",
      title: t("Start a record", "Mula rekod"),
      body: t("Click Record BOC.", "Klik Record BOC."),
      target: { selector: "button", text: "Record BOC" },
      page: "/hse/boc",
      check: { kind: "dom", test: () => /Name of BOC's worker/.test(dialogText()) },
    },
    {
      id: "save-boc",
      title: t("Record what you saw", "Rekod apa yang anda lihat"),
      body: t(
        "Today you saw DEMO Worker Dinesh (IC 900101-01-0004) working on the Pipe Rack at Unit 200, DEMO Teluk Plant, without his harness tied off. Date and time: today, now. Behaviour Undesired, category WAH, rate Major. Findings: Harness not tied off at height. Action: Work stopped, harness tied off. Then click Record BOC.",
        "Hari ini anda melihat DEMO Worker Dinesh (IC 900101-01-0004) bekerja di Pipe Rack, Unit 200, DEMO Teluk Plant, tanpa abah-abah diikat. Tarikh dan masa: hari ini, sekarang. Tingkah laku Undesired, kategori WAH, kadar Major. Penemuan: Harness not tied off at height. Tindakan: Work stopped, harness tied off. Kemudian klik Record BOC.",
      ),
      page: "/hse/boc",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/boc$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [b.bocDate === localToday(), t("The date should be today.", "Tarikh sepatutnya hari ini.")],
            [norm(b.workerName).includes("DINESH"), t("The worker is DEMO Worker Dinesh.", "Pekerja ialah DEMO Worker Dinesh.")],
            [norm(b.area).includes("PIPE RACK"), t("Area should be Pipe Rack.", "Kawasan sepatutnya Pipe Rack.")],
            [norm(b.unit).includes("200"), t("Unit should be Unit 200.", "Unit sepatutnya Unit 200.")],
            [norm(b.location).includes("TELUK"), t("Location should be DEMO Teluk Plant.", "Lokasi sepatutnya DEMO Teluk Plant.")],
            [b.behaviour === "undesired", t("Behaviour should be Undesired.", "Tingkah laku sepatutnya Undesired.")],
            [b.category === "WAH", t("Category should be WAH (work at height).", "Kategori sepatutnya WAH (kerja di tempat tinggi).")],
            [b.rate === "Major", t("Rate should be Major.", "Kadar sepatutnya Major.")],
            [norm(b.findings).includes("HARNESS"), t("Findings should mention the harness.", "Penemuan perlu menyebut abah-abah.")],
          );
        },
        onPass: (_req, res, memory) => {
          memory[NEW_BOC] = (res as { id: number }).id;
        },
      },
      answer: t(
        "Today, DEMO Worker Dinesh, 900101-01-0004, Pipe Rack, Unit 200, DEMO Teluk Plant, Undesired, WAH, Major, findings Harness not tied off at height.",
        "Hari ini, DEMO Worker Dinesh, 900101-01-0004, Pipe Rack, Unit 200, DEMO Teluk Plant, Undesired, WAH, Major, penemuan Harness not tied off at height.",
      ),
    },
    {
      id: "raise-action",
      title: t("Raise an action item", "Bangkitkan item tindakan"),
      body: t(
        "A Major work at height observation needs follow up. On Dinesh's row click Create Open Action Item (the list icon). Corrective action: Harness refresher for the Unit 200 crew. Due date: any day from today on. Then click Create.",
        "Pemerhatian kerja di tempat tinggi yang Major perlu susulan. Pada baris Dinesh klik Create Open Action Item (ikon senarai). Tindakan pembetulan: Harness refresher for the Unit 200 crew. Tarikh akhir: mana-mana hari dari hari ini. Kemudian klik Create.",
      ),
      target: { selector: "tr", text: "Dinesh", then: 'button[title="Create Open Action Item"]' },
      page: "/hse/boc",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/boc\/\d+\/create-action-item$/,
        validate: (req, memory) => {
          const b = req.body ?? {};
          return rules(
            [
              req.path === `/api/hse/boc/${memory[NEW_BOC]}/create-action-item`,
              t("That is a different BOC record. Use the row for DEMO Worker Dinesh.", "Itu rekod BOC lain. Gunakan baris DEMO Worker Dinesh."),
            ],
            [norm(b.correctiveAction).includes("HARNESS"), t("The corrective action should be the harness refresher.", "Tindakan pembetulan sepatutnya latihan semula abah-abah.")],
            [String(b.correctiveActionDueDate ?? "") >= localToday(), t("The due date cannot be in the past.", "Tarikh akhir tidak boleh pada masa lalu.")],
          );
        },
      },
      answer: t(
        "Corrective action Harness refresher for the Unit 200 crew, due today or later.",
        "Tindakan pembetulan Harness refresher for the Unit 200 crew, tarikh akhir hari ini atau kemudian.",
      ),
    },
    {
      id: "read-item",
      title: t("Find it on the list", "Cari dalam senarai"),
      body: t(
        "Open Open Action Item in the sidebar. Your new item is at the top. What did HSEMS write in its Action column?",
        "Buka Open Action Item di bar sisi. Item baharu anda berada di atas. Apakah yang ditulis oleh HSEMS dalam lajur Action?",
      ),
      target: '[data-tour="nav:/hse/open-action-items"]',
      check: {
        kind: "choice",
        options: [
          t("Only the corrective action you typed", "Hanya tindakan pembetulan yang anda taip"),
          t(
            "The BOC details: behaviour, place, rate, findings and the BOC date",
            "Butiran BOC: tingkah laku, tempat, kadar, penemuan dan tarikh BOC",
          ),
          t("Nothing; it is blank until someone types it", "Tiada; ia kosong sehingga seseorang menaipnya"),
        ],
        correct: 1,
        why: t(
          "An item raised from a BOC carries the BOC details, so whoever picks it up knows where it came from without opening the BOC Record. Your corrective action and due date are kept with it.",
          "Item yang dibangkitkan daripada BOC membawa butiran BOC, supaya sesiapa yang mengambilnya tahu asalnya tanpa membuka BOC Record. Tindakan pembetulan dan tarikh akhir anda disimpan bersamanya.",
        ),
      },
      answer: t(
        "The BOC details: Undesired behaviour observed at DEMO Teluk Plant, Pipe Rack / Unit 200, the rate, the findings and the BOC date.",
        "Butiran BOC: Undesired behaviour observed at DEMO Teluk Plant, Pipe Rack / Unit 200, kadar, penemuan dan tarikh BOC.",
      ),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "When the follow up is done, close the BOC case with the tick on its row. Press Next to finish.",
        "Apabila susulan selesai, tutup kes BOC dengan tanda semak pada barisnya. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
