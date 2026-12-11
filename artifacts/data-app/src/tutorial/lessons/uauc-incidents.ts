import type { Lesson } from "../types";
import { dialogText, norm, rules, t } from "./helpers";

// Ids in the dummy data (scripts/tutorial-capture/seed.sql). The lesson test
// fails if a re-capture ever moves them.
const GRATING_UAUC_ID = 900004;
const TELUK = "DEMO Teluk Plant";
const BUKIT = "DEMO Bukit Refinery";

/**
 * Site Reporting, part 1: what is seen on site. Records an unsafe condition,
 * closes one that was fixed, and logs a near miss in the Incident Register.
 */
export const uaucIncidentsLesson: Lesson = {
  id: "uauc-incidents",
  module: "site_reporting",
  title: t("UAUC observations and incidents", "Pemerhatian UAUC dan insiden"),
  summary: t(
    "Record an unsafe condition, close a fixed one, and log a near miss in the Incident Register.",
    "Rekod keadaan tidak selamat, tutup yang telah dibaiki, dan log nyaris kemalangan dalam Daftar Insiden.",
  ),
  minutes: 8,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("What you will record", "Apa yang akan anda rekod"),
      body: t(
        "UAUC means Unsafe Act or Unsafe Condition: something seen on site that could hurt someone before it does. An incident is something that actually happened, including a near miss. Both feed the HSE Dashboard.",
        "UAUC bermaksud Tindakan Tidak Selamat atau Keadaan Tidak Selamat: sesuatu yang dilihat di tapak yang boleh mencederakan seseorang sebelum ia berlaku. Insiden ialah sesuatu yang benar-benar berlaku, termasuk nyaris kemalangan. Kedua-duanya menyumbang kepada HSE Dashboard.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-uauc",
      title: t("Open the UAUC register", "Buka daftar UAUC"),
      body: t(
        "Open Site Reporting in the sidebar, then UAUC Submission Record.",
        "Buka Site Reporting di bar sisi, kemudian UAUC Submission Record.",
      ),
      target: ['[data-tour="nav:/hse/uauc"]', '[data-tour="nav-group:Site Reporting"]'],
      check: { kind: "route", path: /^\/hse\/uauc\/?$/ },
    },
    {
      id: "new-uauc",
      title: t("Start a new record", "Mulakan rekod baharu"),
      body: t("Click Record submission at the top right.", "Klik Record submission di kanan atas."),
      target: { selector: "button", text: "Record submission" },
      page: "/hse/uauc",
      check: { kind: "dom", test: () => dialogText().includes("Record UAUC submission") },
    },
    {
      id: "save-uauc",
      title: t("Record what was seen", "Rekod apa yang dilihat"),
      body: t(
        "Today at DEMO Teluk Plant, Unit 100, during scaffold dismantling, a scaffold platform had missing planks. Work was stopped. Fill in: today's date, company Lenog, your name as reporter, location DEMO Teluk Plant, sub location Unit 100, activity Scaffold dismantling, an observation that mentions the missing planks, type UC (Unsafe Condition), case Scaffolding, gap PLANKS, Stop work Yes, status Open. Then click Record submission.",
        "Hari ini di DEMO Teluk Plant, Unit 100, semasa membuka perancah, sebuah platform perancah kehilangan papan. Kerja dihentikan. Isikan: tarikh hari ini, syarikat Lenog, nama anda sebagai pelapor, lokasi DEMO Teluk Plant, sub lokasi Unit 100, aktiviti Scaffold dismantling, pemerhatian yang menyebut papan yang hilang, jenis UC (Unsafe Condition), kes Scaffolding, jurang PLANKS, Stop work Yes, status Open. Kemudian klik Record submission.",
      ),
      page: "/hse/uauc",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/uauc$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [norm(b.company) === "LENOG", t("Company should be Lenog.", "Syarikat sepatutnya Lenog.")],
            [b.location === TELUK, t("Location should be DEMO Teluk Plant.", "Lokasi sepatutnya DEMO Teluk Plant.")],
            [norm(b.subLocation) === "UNIT 100", t("Sub location should be Unit 100.", "Sub lokasi sepatutnya Unit 100.")],
            [norm(b.observation).includes("PLANK"), t("The observation should mention the missing planks.", "Pemerhatian perlu menyebut papan yang hilang.")],
            [b.classification === "unsafe_condition", t("A missing plank is a condition, not an act: choose UC (Unsafe Condition).", "Papan yang hilang ialah keadaan, bukan tindakan: pilih UC (Unsafe Condition).")],
            [b.caseSpecific === "Scaffolding", t("Case specific should be Scaffolding.", "Case specific sepatutnya Scaffolding.")],
            [b.gaps === "PLANKS", t("Gap should be PLANKS.", "Gap sepatutnya PLANKS.")],
            [b.stopWork === true, t("Work was stopped, so Stop work should be Yes.", "Kerja dihentikan, jadi Stop work sepatutnya Yes.")],
            [b.status === "open", t("Leave the status Open: the planks are not replaced yet.", "Biarkan status Open: papan belum diganti.")],
          );
        },
      },
      hint: t(
        "Location, Case specific and Gaps are search lists: click them and type a few letters.",
        "Location, Case specific dan Gaps ialah senarai carian: klik dan taip beberapa huruf.",
      ),
      answer: t(
        "Company Lenog, location DEMO Teluk Plant, sub location Unit 100, observation with the word planks, type UC, case Scaffolding, gap PLANKS, Stop work Yes, status Open.",
        "Syarikat Lenog, lokasi DEMO Teluk Plant, sub lokasi Unit 100, pemerhatian dengan perkataan planks, jenis UC, kes Scaffolding, gap PLANKS, Stop work Yes, status Open.",
      ),
    },
    {
      id: "close-grating",
      title: t("Close a fixed observation", "Tutup pemerhatian yang telah dibaiki"),
      body: t(
        "The damaged grating at DEMO Bukit Refinery (22 July) has now been replaced. On its row, click the tick button (Close report).",
        "Jeriji rosak di DEMO Bukit Refinery (22 Julai) kini telah diganti. Pada barisnya, klik butang tanda (Close report).",
      ),
      target: { selector: "tr", text: "Damaged grating", then: 'button[title="Close report"]' },
      page: "/hse/uauc",
      check: {
        kind: "request",
        method: "PATCH",
        path: /^\/api\/hse\/uauc\/\d+$/,
        validate: (req) =>
          rules(
            [req.path.endsWith(`/${GRATING_UAUC_ID}`), t("That is a different report. Close the damaged grating one.", "Itu laporan lain. Tutup laporan jeriji rosak.")],
            [req.body?.status === "closed", t("Use the Close report button so the status becomes Closed.", "Gunakan butang Close report supaya status menjadi Closed.")],
          ),
      },
    },
    {
      id: "open-incidents",
      title: t("Open the Incident Register", "Buka Daftar Insiden"),
      body: t("In Site Reporting, click Incident Register.", "Dalam Site Reporting, klik Incident Register."),
      target: ['[data-tour="nav:/hse/incidents"]', '[data-tour="nav-group:Site Reporting"]'],
      check: { kind: "route", path: /^\/hse\/incidents\/?$/ },
    },
    {
      id: "new-incident",
      title: t("Start an incident record", "Mulakan rekod insiden"),
      body: t("Click Record incident.", "Klik Record incident."),
      target: { selector: "button", text: "Record incident" },
      page: "/hse/incidents",
      check: { kind: "dom", test: () => dialogText().includes("Record incident") },
    },
    {
      id: "save-incident",
      title: t("Log a near miss", "Log nyaris kemalangan"),
      body: t(
        "Today at DEMO Bukit Refinery, project Tank Cleaning, a scaffold tube rolled off a platform and fell inside the barricaded zone. Nobody was hurt. Record it: today's date, location DEMO Bukit Refinery, project Tank Cleaning, type Near Miss, severity 2 (Minor: it could have needed first aid), a description that mentions the scaffold tube, status Open. Then click Record incident.",
        "Hari ini di DEMO Bukit Refinery, projek Tank Cleaning, sebatang tiub perancah tergolek dari platform dan jatuh di dalam zon berpenghadang. Tiada siapa cedera. Rekodkan: tarikh hari ini, lokasi DEMO Bukit Refinery, projek Tank Cleaning, jenis Near Miss, keterukan 2 (Minor: ia mungkin memerlukan pertolongan cemas), keterangan yang menyebut tiub perancah, status Open. Kemudian klik Record incident.",
      ),
      page: "/hse/incidents",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/incidents$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [b.location === BUKIT, t("Location should be DEMO Bukit Refinery.", "Lokasi sepatutnya DEMO Bukit Refinery.")],
            [b.projectName === "Tank Cleaning", t("Project should be Tank Cleaning (choose the location first).", "Projek sepatutnya Tank Cleaning (pilih lokasi dahulu).")],
            [b.incidentType === "near_miss", t("Nobody was hurt, so the type is Near Miss.", "Tiada siapa cedera, jadi jenisnya Near Miss.")],
            [Number(b.severityScore) === 2, t("Severity should be 2, Minor.", "Keterukan sepatutnya 2, Minor.")],
            [norm(b.description).includes("TUBE"), t("The description should mention the scaffold tube.", "Keterangan perlu menyebut tiub perancah.")],
            [b.status === "open", t("Leave it Open until the investigation is done.", "Biarkan Open sehingga siasatan selesai.")],
          );
        },
      },
      hint: t(
        "The Project list only fills in after you choose the location.",
        "Senarai Project hanya diisi selepas anda memilih lokasi.",
      ),
      answer: t(
        "Location DEMO Bukit Refinery, project Tank Cleaning, type Near Miss, severity 2, description mentioning the tube, status Open.",
        "Lokasi DEMO Bukit Refinery, projek Tank Cleaning, jenis Near Miss, keterukan 2, keterangan menyebut tiub, status Open.",
      ),
    },
    {
      id: "count-open",
      title: t("Check the register", "Semak daftar"),
      body: t(
        "Your near miss is now in the list. How many incidents are open, including yours?",
        "Nyaris kemalangan anda kini dalam senarai. Berapa banyak insiden yang terbuka, termasuk anda punya?",
      ),
      page: "/hse/incidents",
      check: {
        kind: "choice",
        options: [t("1", "1"), t("2", "2"), t("3", "3"), t("6", "6")],
        correct: 2,
        why: t("Read the Open card at the top of the page.", "Baca kad Open di bahagian atas halaman."),
      },
      answer: t("3: the two that were already open, plus yours.", "3: dua yang sudah terbuka, ditambah anda punya."),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "Open records are what the dashboard counts as open incidents and open UAUC. Close a record only when the fix is in place, and the dashboard stays true. Press Next to finish.",
        "Rekod terbuka ialah apa yang dikira oleh papan pemuka sebagai insiden terbuka dan UAUC terbuka. Tutup rekod hanya apabila pembaikan telah dibuat, dan papan pemuka kekal tepat. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
