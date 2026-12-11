import type { Lesson } from "../types";
import { dialogText, localToday, norm, rules, t } from "./helpers";

const TITLE = "DEMO Working at Height refresher";
const NEW_TRAINING = "training.id";
const SESSION_CHIP = `button[title^="${TITLE}"]`;
// The X in the corner of an open app dialog (not the tutorial card).
const DIALOG_CLOSE = '[role="dialog"]:not([data-testid="tutorial-card"]) > button.absolute.right-4';
// Fixed ids from the dummy HSE Matrix (seed.sql).
const RIGGER = "00000000-0000-4000-8000-900000000201";
const WORK_AT_HEIGHT = "00000000-0000-4000-8000-900000000302";

const tab = (label: string) => ({ selector: 'nav[aria-label="HSE Training sections"] a', text: label });
const sessionPath = (memory: Record<string, unknown>, rest = "") => `/api/hse/training/${String(memory[NEW_TRAINING])}${rest}`;

/**
 * HSE Training: plans a session, records who attended, completes it, then
 * makes the HSE Matrix require that training for a position.
 */
export const trainingLesson: Lesson = {
  id: "training",
  module: "training",
  title: t("HSE Training: plan, attend, matrix", "HSE Training: rancang, hadir, matriks"),
  summary: t(
    "Schedule a training, record attendance, mark it completed, and set what a position must attend.",
    "Jadualkan latihan, rekod kehadiran, tandakan selesai, dan tetapkan latihan wajib bagi sesuatu jawatan.",
  ),
  minutes: 8,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("One session, start to finish", "Satu sesi, dari mula hingga akhir"),
      body: t(
        "A training session moves from Planned or Scheduled to Completed (or Cancelled). Only Completed sessions count toward training hours, and a session dated in the future can never be marked Completed.",
        "Sesi latihan bergerak dari Planned atau Scheduled kepada Completed (atau Cancelled). Hanya sesi Completed dikira dalam jam latihan, dan sesi bertarikh akan datang tidak boleh ditandakan Completed.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-register",
      title: t("Open the Training Register", "Buka Training Register"),
      body: t("Open HSE Training in the sidebar, then Training Register.", "Buka HSE Training di bar sisi, kemudian Training Register."),
      target: ['[data-tour="nav:/hse/training/register"]', '[data-tour="nav-group:HSE Training"]'],
      check: { kind: "route", path: /^\/hse\/training\/register\/?$/ },
    },
    {
      id: "new-training",
      title: t("Add a session", "Tambah sesi"),
      body: t("Click Add training.", "Klik Add training."),
      target: { selector: "button", text: "Add training" },
      page: "/hse/training/register",
      check: { kind: "dom", test: () => /Save training/.test(dialogText()) },
    },
    {
      id: "save-training",
      title: t("Schedule the refresher", "Jadualkan latihan ulangan"),
      body: t(
        `Title: ${TITLE}. Date: today, 09:00 to 12:00. Venue: DEMO Kemaman Yard training room. Trainer: your name. Category: Refresher Training. Status: Scheduled. Planned participants: 12. Then click Save training.`,
        `Tajuk: ${TITLE}. Tarikh: hari ini, 09:00 hingga 12:00. Tempat: DEMO Kemaman Yard training room. Jurulatih: nama anda. Kategori: Refresher Training. Status: Scheduled. Peserta dirancang: 12. Kemudian klik Save training.`,
      ),
      page: "/hse/training/register",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/training$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [norm(b.title) === norm(TITLE), t(`The title is ${TITLE}.`, `Tajuknya ${TITLE}.`)],
            [b.trainingDate === localToday(), t("The date should be today.", "Tarikh sepatutnya hari ini.")],
            [
              String(b.startTime ?? "").startsWith("09:00") && String(b.endTime ?? "").startsWith("12:00"),
              t("The time is 09:00 to 12:00.", "Masanya 09:00 hingga 12:00."),
            ],
            [norm(b.venue).includes("KEMAMAN"), t("The venue is DEMO Kemaman Yard training room.", "Tempatnya DEMO Kemaman Yard training room.")],
            [!!String(b.trainer ?? "").trim(), t("Fill in Trainer with your name.", "Isi Trainer dengan nama anda.")],
            [b.category === "Refresher Training", t("The category is Refresher Training.", "Kategorinya Refresher Training.")],
            [b.status === "Scheduled", t("The status is Scheduled.", "Statusnya Scheduled.")],
            [Number(b.plannedParticipants) === 12, t("Planned participants: 12.", "Peserta dirancang: 12.")],
          );
        },
        onPass: (_req, res, memory) => {
          memory[NEW_TRAINING] = (res as { id: string }).id;
        },
      },
      answer: t(
        `${TITLE}, today, 09:00 to 12:00, DEMO Kemaman Yard training room, your name, Refresher Training, Scheduled, 12.`,
        `${TITLE}, hari ini, 09:00 hingga 12:00, DEMO Kemaman Yard training room, nama anda, Refresher Training, Scheduled, 12.`,
      ),
    },
    {
      id: "open-planner",
      title: t("See it on the planner", "Lihat dalam perancang"),
      body: t("Click the Training Planner tab.", "Klik tab Training Planner."),
      target: tab("Training Planner"),
      page: "/hse/training/register",
      check: { kind: "route", path: /^\/hse\/training\/planner\/?$/ },
    },
    {
      id: "open-session",
      title: t("Open the session", "Buka sesi"),
      body: t(
        "Today is circled on the calendar. Click your refresher on it to open the session.",
        "Hari ini dibulatkan pada kalendar. Klik latihan ulangan anda padanya untuk membuka sesi.",
      ),
      hint: t(
        "If the calendar shows another month, click Today at the top right.",
        "Jika kalendar menunjukkan bulan lain, klik Today di atas kanan.",
      ),
      target: SESSION_CHIP,
      page: "/hse/training/planner",
      check: {
        kind: "dom",
        test: () => {
          const text = dialogText();
          return text.includes(TITLE) && /Update training status/.test(text);
        },
      },
    },
    {
      id: "open-attendance",
      title: t("Take attendance", "Ambil kehadiran"),
      body: t(
        "Click Attendance & QR. People can scan the QR code to sign in on their own phone; here you will record one person by hand.",
        "Klik Attendance & QR. Peserta boleh mengimbas kod QR untuk mendaftar dengan telefon sendiri; di sini anda akan merekod seorang secara manual.",
      ),
      target: { selector: "button", text: "Attendance & QR" },
      page: "/hse/training/planner",
      check: { kind: "dom", test: () => dialogText().includes(`Attendance & QR · ${TITLE}`) },
    },
    {
      id: "open-manual",
      title: t("Add by hand", "Tambah secara manual"),
      body: t("Click Add Manual Attendance.", "Klik Add Manual Attendance."),
      target: { selector: "button", text: "Add Manual Attendance" },
      page: "/hse/training/planner",
      check: { kind: "dom", test: () => /Confirmation status/.test(dialogText()) },
    },
    {
      id: "save-attendance",
      title: t("Record who came", "Rekod siapa yang hadir"),
      body: t(
        "Full name: DEMO Worker Chong. NRIC: 900101-01-0003. Company: Demo Contractor Sdn Bhd. Participant type: Contract Manpower. Confirmation status: Present. Then click Save attendance.",
        "Nama penuh: DEMO Worker Chong. NRIC: 900101-01-0003. Syarikat: Demo Contractor Sdn Bhd. Jenis peserta: Contract Manpower. Status pengesahan: Present. Kemudian klik Save attendance.",
      ),
      page: "/hse/training/planner",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/training\/[^/]+\/attendance$/,
        validate: (req, memory) => {
          const b = req.body ?? {};
          const p = (b.participant ?? {}) as Record<string, unknown>;
          return rules(
            [req.path === sessionPath(memory, "/attendance"), t(`Record attendance on ${TITLE}.`, `Rekod kehadiran pada ${TITLE}.`)],
            [norm(p.name).includes("CHONG"), t("The name is DEMO Worker Chong.", "Namanya DEMO Worker Chong.")],
            [
              norm(p.identification).replace(/[\s-]/g, "") === "900101010003",
              t("NRIC should be 900101-01-0003.", "NRIC sepatutnya 900101-01-0003."),
            ],
            [norm(p.company).includes("DEMO CONTRACTOR"), t("Company: Demo Contractor Sdn Bhd.", "Syarikat: Demo Contractor Sdn Bhd.")],
            [p.participantType === "Contract Manpower", t("The participant type is Contract Manpower.", "Jenis peserta ialah Contract Manpower.")],
            [b.status === "Present", t("Confirmation status: Present.", "Status pengesahan: Present.")],
          );
        },
      },
      answer: t(
        "DEMO Worker Chong, 900101-01-0003, Demo Contractor Sdn Bhd, Contract Manpower, Present.",
        "DEMO Worker Chong, 900101-01-0003, Demo Contractor Sdn Bhd, Contract Manpower, Present.",
      ),
    },
    {
      id: "complete",
      title: t("Close the session", "Tutup sesi"),
      body: t(
        "The refresher is over. Close the attendance window with the X at its top right, click the session on the calendar again, and set Update training status to Completed.",
        "Latihan ulangan telah tamat. Tutup tetingkap kehadiran dengan X di atas kanannya, klik sesi pada kalendar sekali lagi, dan tetapkan Update training status kepada Completed.",
      ),
      target: ["#detail-status", DIALOG_CLOSE, SESSION_CHIP],
      page: "/hse/training/planner",
      check: {
        kind: "request",
        method: "PATCH",
        path: /^\/api\/hse\/training\/[^/]+\/status$/,
        validate: (req, memory) =>
          rules(
            [req.path === sessionPath(memory, "/status"), t(`Change the status of ${TITLE}.`, `Tukar status ${TITLE}.`)],
            [req.body?.status === "Completed", t("Set the status to Completed.", "Tetapkan status kepada Completed.")],
          ),
      },
      answer: t("Status: Completed.", "Status: Completed."),
    },
    {
      id: "read-final",
      title: t("Completed is final", "Completed adalah muktamad"),
      body: t(
        "Open the Update training status list again. What can a Completed session be changed to?",
        "Buka senarai Update training status sekali lagi. Sesi Completed boleh ditukar kepada apa?",
      ),
      page: "/hse/training/planner",
      check: {
        kind: "choice",
        options: [
          t("Back to Planned or Scheduled", "Kembali kepada Planned atau Scheduled"),
          t("Cancelled", "Cancelled"),
          t("Nothing: it stays Completed", "Tiada: ia kekal Completed"),
        ],
        correct: 2,
        why: t(
          "Completed is the end of the road, so the hours and attendance it reports cannot be undone by accident. A Cancelled session, by contrast, can be planned again.",
          "Completed ialah penamat, supaya jam dan kehadiran yang dilaporkan tidak boleh dibatalkan secara tidak sengaja. Sesi Cancelled pula boleh dirancang semula.",
        ),
      },
      answer: t("Nothing: it stays Completed.", "Tiada: ia kekal Completed."),
    },
    {
      id: "read-hours",
      title: t("What it adds", "Apa yang ditambah"),
      body: t(
        "Your refresher ran 09:00 to 12:00, with 12 planned and 1 recorded present. How many hours does it add to Training Hours on the Overview?",
        "Latihan ulangan anda berjalan 09:00 hingga 12:00, 12 dirancang dan 1 direkod hadir. Berapa jam yang ditambah kepada Training Hours di Overview?",
      ),
      check: {
        kind: "choice",
        options: [t("0", "0"), t("3", "3"), t("12", "12"), t("36", "36")],
        correct: 1,
        why: t(
          "Training Hours count each Completed session's own length once: 3 hours. Hours multiplied by the people present are man hours, which Training Analytics reports from attendance, not from the planned number.",
          "Training Hours mengira tempoh setiap sesi Completed sekali: 3 jam. Jam didarab dengan bilangan yang hadir ialah jam kerja, yang dilaporkan Training Analytics daripada kehadiran, bukan bilangan dirancang.",
        ),
      },
      answer: t("3.", "3."),
    },
    {
      id: "open-matrix",
      title: t("Open the HSE Matrix", "Buka HSE Matrix"),
      body: t(
        "The HSE Matrix says which training each position must hold. Click the HSE Matrix tab.",
        "HSE Matrix menyatakan latihan yang wajib bagi setiap jawatan. Klik tab HSE Matrix.",
      ),
      target: tab("HSE Matrix"),
      page: "/hse/training/planner",
      check: { kind: "route", path: /^\/hse\/training\/matrix\/?$/ },
    },
    {
      id: "tick-requirement",
      title: t("Require it for riggers", "Wajibkan untuk rigger"),
      body: t(
        "Riggers will now work from the new jetty platform. In the Rigger row, click the DEMO Working at Height cell so it shows X.",
        "Rigger kini akan bekerja dari platform jeti baharu. Pada baris Rigger, klik sel DEMO Working at Height supaya ia menunjukkan X.",
      ),
      target: `button[aria-label="Rigger — DEMO Working at Height"]`,
      page: "/hse/training/matrix",
      check: {
        kind: "request",
        method: "PUT",
        path: /^\/api\/hse\/training\/matrix\/requirements$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [
              b.positionId === RIGGER && b.trainingTypeId === WORK_AT_HEIGHT,
              t("Use the Rigger row, DEMO Working at Height column.", "Gunakan baris Rigger, lajur DEMO Working at Height."),
            ],
            [b.required === true, t("The cell should end up ticked (X).", "Sel itu sepatutnya bertanda (X).")],
          );
        },
      },
      answer: t("Rigger row, DEMO Working at Height column.", "Baris Rigger, lajur DEMO Working at Height."),
    },
    {
      id: "read-frequency",
      title: t("Read the frequency", "Baca kekerapan"),
      body: t(
        "Look under the course name. How often must a rigger now renew Working at Height?",
        "Lihat di bawah nama kursus. Berapa kerap rigger kini perlu memperbaharui Working at Height?",
      ),
      page: "/hse/training/matrix",
      check: {
        kind: "choice",
        options: [t("Every year", "Setiap tahun"), t("Every 2 years", "Setiap 2 tahun"), t("Every 3 years", "Setiap 3 tahun"), t("Never", "Tidak perlu")],
        correct: 1,
        why: t(
          "The row under each course name is its frequency: DEMO Working at Height reads 2 Years. Induction reads No Expiry, so it is taken once.",
          "Baris di bawah nama kursus ialah kekerapannya: DEMO Working at Height menunjukkan 2 Years. Induction menunjukkan No Expiry, jadi ia diambil sekali sahaja.",
        ),
      },
      answer: t("Every 2 years.", "Setiap 2 tahun."),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "Attendance & Records lists every session's attendees, and Training Analytics turns them into hours and man hours. Press Next to finish.",
        "Attendance & Records menyenaraikan peserta setiap sesi, dan Training Analytics menukarkannya kepada jam dan jam kerja. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
