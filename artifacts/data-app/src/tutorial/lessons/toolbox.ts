import type { Lesson } from "../types";
import { dialogText, norm, rules, t } from "./helpers";

/** Id of the meeting the learner registers, kept for the later steps. */
const MEETING = "toolboxMeetingId";

function signedIn(): number {
  const m = dialogText().match(/Signed in \((\d+)\)/i);
  return m ? Number(m[1]) : 0;
}

/**
 * Site Reporting, part 2: the morning toolbox meeting. Registers a meeting,
 * shows its QR, watches the (dummy) crew sign in, adds a name by hand and
 * closes attendance.
 */
export const toolboxLesson: Lesson = {
  id: "toolbox",
  module: "site_reporting",
  title: t("Toolbox meeting and QR attendance", "Mesyuarat toolbox dan kehadiran QR"),
  summary: t(
    "Register the morning toolbox meeting, show the QR, check sign ins, add a name by hand and close attendance.",
    "Daftar mesyuarat toolbox pagi, papar QR, semak daftar masuk, tambah nama secara manual dan tutup kehadiran.",
  ),
  minutes: 7,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("Before the briefing", "Sebelum taklimat"),
      body: t(
        "Every toolbox meeting is registered here before it starts. HSEMS then shows a QR code; the crew scan it with their phones to sign the attendance list, so nobody types names from a paper sheet.",
        "Setiap mesyuarat toolbox didaftarkan di sini sebelum bermula. HSEMS kemudian memaparkan kod QR; pekerja mengimbasnya dengan telefon untuk menandatangani senarai kehadiran, jadi tiada siapa perlu menaip nama dari kertas.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-toolbox",
      title: t("Open Toolbox Meeting", "Buka Toolbox Meeting"),
      body: t("In Site Reporting, click Toolbox Meeting.", "Dalam Site Reporting, klik Toolbox Meeting."),
      target: ['[data-tour="nav:/hse/toolbox"]', '[data-tour="nav-group:Site Reporting"]'],
      check: { kind: "route", path: /^\/hse\/toolbox\/?$/ },
    },
    {
      id: "new-meeting",
      title: t("Register the meeting", "Daftar mesyuarat"),
      body: t("Click Register Toolbox Meeting.", "Klik Register Toolbox Meeting."),
      target: { selector: "button", text: "Register Toolbox Meeting" },
      page: "/hse/toolbox",
      check: { kind: "dom", test: () => dialogText().includes("Once saved you get a QR code") },
    },
    {
      id: "save-meeting",
      title: t("Fill in the briefing", "Isi maklumat taklimat"),
      body: t(
        "Today at 0730, location DEMO Muara Terminal, sub location Jetty 2. Two topics: Lifting with tag lines, and Heat stress (use Add topic for the second). Led by you. Then click Save & show QR.",
        "Hari ini jam 0730, lokasi DEMO Muara Terminal, sub lokasi Jetty 2. Dua topik: Lifting with tag lines, dan Heat stress (gunakan Add topic untuk yang kedua). Diketuai oleh anda. Kemudian klik Save & show QR.",
      ),
      page: "/hse/toolbox",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/toolbox$/,
        validate: (req) => {
          const b = req.body ?? {};
          const topics = Array.isArray(b.topics) ? (b.topics as unknown[]).map(norm) : [];
          return rules(
            [norm(b.meetingTime) === "0730", t("Time should be 0730.", "Masa sepatutnya 0730.")],
            [norm(b.location) === "DEMO MUARA TERMINAL", t("Location should be DEMO Muara Terminal.", "Lokasi sepatutnya DEMO Muara Terminal.")],
            [norm(b.subLocation) === "JETTY 2", t("Sub location should be Jetty 2.", "Sub lokasi sepatutnya Jetty 2.")],
            [topics.length === 2, t("Enter exactly two topics, one per row.", "Masukkan tepat dua topik, satu setiap baris.")],
            [topics.some((x) => x.includes("LIFTING")), t("One topic should be Lifting with tag lines.", "Satu topik sepatutnya Lifting with tag lines.")],
            [topics.some((x) => x.includes("HEAT")), t("One topic should be Heat stress.", "Satu topik sepatutnya Heat stress.")],
            [norm(b.ledBy) !== "", t("Led By should be your name.", "Led By sepatutnya nama anda.")],
          );
        },
        onPass: (_req, res, memory) => {
          memory[MEETING] = (res as { id: number }).id;
        },
      },
      hint: t(
        "Click Add topic under the first topic to get a second row.",
        "Klik Add topic di bawah topik pertama untuk mendapatkan baris kedua.",
      ),
      answer: t(
        "Time 0730, location DEMO Muara Terminal, sub location Jetty 2, topics Lifting with tag lines and Heat stress, Led By your name.",
        "Masa 0730, lokasi DEMO Muara Terminal, sub lokasi Jetty 2, topik Lifting with tag lines dan Heat stress, Led By nama anda.",
      ),
    },
    {
      id: "qr",
      title: t("The QR for the crew", "QR untuk pekerja"),
      body: t(
        "This is the meeting's QR. On site you show this screen, or print it, and each worker scans it and enters their own details. In this lesson three dummy workers scan it for you. Press Next.",
        "Ini ialah QR mesyuarat. Di tapak anda tunjukkan skrin ini, atau cetaknya, dan setiap pekerja mengimbasnya dan memasukkan butiran sendiri. Dalam pelajaran ini tiga pekerja contoh mengimbasnya untuk anda. Tekan Seterusnya.",
      ),
      target: "canvas",
      check: { kind: "next" },
    },
    {
      id: "refresh",
      title: t("See who signed in", "Lihat siapa yang telah mendaftar"),
      body: t(
        "While this window is open the Signed in list updates by itself every few seconds; Refresh checks straight away. Wait, or click Refresh, until the three workers show.",
        "Semasa tetingkap ini dibuka, senarai Signed in dikemas kini sendiri setiap beberapa saat; Refresh menyemak serta-merta. Tunggu, atau klik Refresh, sehingga tiga pekerja dipaparkan.",
      ),
      target: 'button[title="Check for new sign-ins"]',
      check: { kind: "dom", test: () => signedIn() >= 3 },
      hint: t(
        "If you closed the meeting window, click the meeting at the top of the list to open it again.",
        "Jika anda menutup tetingkap mesyuarat, klik mesyuarat di bahagian atas senarai untuk membukanya semula.",
      ),
    },
    {
      id: "add-by-hand",
      title: t("Add someone without a phone", "Tambah seseorang tanpa telefon"),
      body: t(
        "A visitor, DEMO Visitor Farah from Demo Petrochem, could not scan. Under Add participants by hand, type her name, set the company to Demo Petrochem and the category to Visitor, then click Add 1 to attendance.",
        "Seorang pelawat, DEMO Visitor Farah dari Demo Petrochem, tidak dapat mengimbas. Di bawah Add participants by hand, taip namanya, tetapkan syarikat kepada Demo Petrochem dan kategori kepada Visitor, kemudian klik Add 1 to attendance.",
      ),
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/toolbox\/\d+\/attendees$/,
        validate: (req, memory) => {
          const list = (req.body?.attendees as Record<string, unknown>[]) ?? [];
          const a = list[0] ?? {};
          return rules(
            [req.path.includes(`/${memory[MEETING]}/`), t("Add her to the meeting you just registered.", "Tambah beliau ke mesyuarat yang baru anda daftarkan.")],
            [list.length === 1, t("Add exactly one person.", "Tambah tepat seorang.")],
            [norm(a.name) === "DEMO VISITOR FARAH", t("Name should be DEMO Visitor Farah.", "Nama sepatutnya DEMO Visitor Farah.")],
            [norm(a.company) === "DEMO PETROCHEM", t("Company should be Demo Petrochem.", "Syarikat sepatutnya Demo Petrochem.")],
            [a.manpowerType === "visitor", t("Her category should be Visitor.", "Kategori beliau sepatutnya Visitor.")],
          );
        },
      },
      answer: t(
        "Name DEMO Visitor Farah, company Demo Petrochem, category Visitor, then Add 1 to attendance.",
        "Nama DEMO Visitor Farah, syarikat Demo Petrochem, kategori Visitor, kemudian Add 1 to attendance.",
      ),
    },
    {
      id: "close-attendance",
      title: t("Close attendance", "Tutup kehadiran"),
      body: t(
        "The briefing is over. Click Close beside the QR so nobody can sign in afterwards.",
        "Taklimat telah tamat. Klik Close di sebelah QR supaya tiada siapa boleh mendaftar selepas itu.",
      ),
      target: '[data-tour="toolbox-attendance-toggle"]',
      check: {
        kind: "request",
        method: "PATCH",
        path: /^\/api\/hse\/toolbox\/\d+$/,
        validate: (req, memory) =>
          rules(
            [req.path.endsWith(`/${memory[MEETING]}`), t("Close the meeting you registered.", "Tutup mesyuarat yang anda daftarkan.")],
            [req.body?.attendanceOpen === false, t("Attendance should end up closed.", "Kehadiran sepatutnya ditutup.")],
          ),
      },
    },
    {
      id: "count",
      title: t("Check the list", "Semak senarai"),
      body: t("How many people are on this meeting's attendance list now?", "Berapa ramai orang dalam senarai kehadiran mesyuarat ini sekarang?"),
      check: {
        kind: "choice",
        options: [t("3", "3"), t("4", "4"), t("5", "5")],
        correct: 1,
        why: t("Read the number beside Signed in.", "Baca nombor di sebelah Signed in."),
      },
      answer: t("4: the three who scanned plus the visitor you added.", "4: tiga yang mengimbas ditambah pelawat yang anda tambah."),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "Photos of the briefing can be added on the same screen, and Generate Report gives the signed attendance form. Press Next to finish.",
        "Foto taklimat boleh ditambah pada skrin yang sama, dan Generate Report memberikan borang kehadiran yang ditandatangani. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
