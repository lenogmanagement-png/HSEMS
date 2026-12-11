import type { Lesson } from "../types";
import { exists } from "../dom";
import { t } from "./helpers";

function sidebarState(): "expanded" | "collapsed" | null {
  const el = document.querySelector<HTMLElement>('[data-collapsible][data-state], .group.peer[data-state]');
  const state = el?.dataset.state;
  return state === "expanded" || state === "collapsed" ? state : null;
}

function currentTheme(): "dark" | "light" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/**
 * HSEMS Basics: finding your way around. Every later lesson assumes it.
 * Each step is checked on the screen itself, so the learner moves on only by
 * actually doing the thing.
 */
export const basicsLesson: Lesson = {
  id: "basics",
  module: "basics",
  title: t("HSEMS basics", "Asas HSEMS"),
  summary: t(
    "The sidebar and its groups, the narrow sidebar, reading a register, refreshing, dark mode and signing out.",
    "Bar sisi dan kumpulannya, bar sisi sempit, membaca daftar, muat semula, mod gelap dan log keluar.",
  ),
  minutes: 5,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "welcome",
      title: t("Welcome to HSEMS", "Selamat datang ke HSEMS"),
      body: t(
        "You are in tutorial mode. The orange frame means everything on screen is dummy data and nothing you do is saved. Each step tells you what to do, and the lesson moves on only when you have done it correctly.",
        "Anda berada dalam mod tutorial. Bingkai oren bermaksud semua di skrin ialah data contoh dan tiada apa yang anda lakukan akan disimpan. Setiap langkah memberitahu apa yang perlu dilakukan, dan pelajaran hanya diteruskan apabila anda melakukannya dengan betul.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-group",
      title: t("Open a group", "Buka kumpulan"),
      body: t(
        "The sidebar on the left lists every HSEMS screen, grouped by area. Click Site Reporting to open that group.",
        "Bar sisi di sebelah kiri menyenaraikan setiap skrin HSEMS, dikumpulkan mengikut bidang. Klik Site Reporting untuk membuka kumpulan itu.",
      ),
      target: '[data-tour="nav-group:Site Reporting"]',
      check: {
        kind: "dom",
        test: () =>
          exists('[data-tour="nav-group:Site Reporting"][data-state="open"]') || exists('[data-tour="nav:/hse/uauc"]'),
      },
      hint: t(
        "Site Reporting is the third entry in the sidebar, under HSE Admin.",
        "Site Reporting ialah entri ketiga dalam bar sisi, di bawah HSE Admin.",
      ),
    },
    {
      id: "open-page",
      title: t("Open a page", "Buka halaman"),
      body: t(
        "Now click UAUC Submission Record. This is where unsafe acts and unsafe conditions seen on site are recorded.",
        "Sekarang klik UAUC Submission Record. Di sinilah tindakan tidak selamat dan keadaan tidak selamat yang dilihat di tapak direkodkan.",
      ),
      target: ['[data-tour="nav:/hse/uauc"]', '[data-tour="nav-group:Site Reporting"]'],
      check: { kind: "route", path: /^\/hse\/uauc\/?$/ },
    },
    {
      id: "read-register",
      title: t("Read the register", "Baca daftar"),
      body: t(
        "The cards at the top count the records in the list. How many UAUC observations are still open?",
        "Kad di bahagian atas mengira rekod dalam senarai. Berapa banyak pemerhatian UAUC yang masih terbuka?",
      ),
      page: "/hse/uauc",
      check: {
        kind: "choice",
        options: [t("None", "Tiada"), t("2", "2"), t("5", "5"), t("7", "7")],
        correct: 1,
        why: t(
          "Look at the Open card at the top of the page, or count the rows marked Open.",
          "Lihat kad Open di bahagian atas halaman, atau kira baris yang bertanda Open.",
        ),
      },
      answer: t("2 observations are open; the other 5 are closed.", "2 pemerhatian terbuka; 5 yang lain telah ditutup."),
    },
    {
      id: "collapse-sidebar",
      title: t("Make the sidebar narrow", "Kecilkan bar sisi"),
      body: t(
        "On a small screen you can shrink the sidebar to icons. Click the sidebar button at the top left of the header.",
        "Pada skrin kecil anda boleh mengecilkan bar sisi kepada ikon. Klik butang bar sisi di bahagian kiri atas pengepala.",
      ),
      target: '[data-tour="sidebar-toggle"]',
      check: { kind: "dom", test: () => sidebarState() === "collapsed" },
    },
    {
      id: "icon-dashboard",
      title: t("Use the icons", "Gunakan ikon"),
      body: t(
        "Every page is still there as an icon; a group's icon opens a list of its pages. Click the first icon to go back to the HSE Dashboard.",
        "Setiap halaman masih ada sebagai ikon; ikon kumpulan membuka senarai halamannya. Klik ikon pertama untuk kembali ke HSE Dashboard.",
      ),
      target: '[data-tour="nav:/hse/dashboard"]',
      check: { kind: "route", path: /^\/hse\/dashboard\/?$/ },
      hint: t("Hover over an icon to see its name.", "Halakan tetikus pada ikon untuk melihat namanya."),
    },
    {
      id: "expand-sidebar",
      title: t("Bring the sidebar back", "Kembalikan bar sisi"),
      body: t(
        "Click the same sidebar button again to show the full sidebar.",
        "Klik butang bar sisi yang sama sekali lagi untuk memaparkan bar sisi penuh.",
      ),
      target: '[data-tour="sidebar-toggle"]',
      check: { kind: "dom", test: () => sidebarState() === "expanded" },
    },
    {
      id: "refresh",
      title: t("Refresh the data", "Muat semula data"),
      body: t(
        "Records entered by colleagues appear when the page reloads its data. Click the refresh button at the top right instead of reloading the browser.",
        "Rekod yang dimasukkan oleh rakan sekerja akan muncul apabila halaman memuat semula datanya. Klik butang muat semula di kanan atas dan bukannya memuat semula pelayar.",
      ),
      target: '[data-tour="header-refresh"]',
      check: { kind: "dom", test: () => exists({ selector: "li, [role='status']", text: "Refreshed" }) },
    },
    {
      id: "theme",
      title: t("Light or dark", "Cerah atau gelap"),
      body: t(
        "Switch between light and dark mode with the sun or moon button at the bottom of the sidebar. Click it now.",
        "Tukar antara mod cerah dan gelap dengan butang matahari atau bulan di bahagian bawah bar sisi. Klik sekarang.",
      ),
      target: '[data-tour="theme-toggle"]',
      check: {
        kind: "dom",
        test: (memory) => {
          if (!memory.startTheme) memory.startTheme = currentTheme();
          return currentTheme() !== memory.startTheme;
        },
      },
      hint: t(
        "The same switch is also in the menu under your name at the top right.",
        "Suis yang sama juga ada dalam menu di bawah nama anda di kanan atas.",
      ),
    },
    {
      id: "user-menu",
      title: t("Your menu", "Menu anda"),
      body: t(
        "Click your name at the top right. Sign out is in this menu; do not click it during the lesson.",
        "Klik nama anda di kanan atas. Log keluar ada dalam menu ini; jangan klik semasa pelajaran.",
      ),
      target: '[data-tour="header-user-menu"]',
      check: { kind: "dom", test: () => exists({ selector: '[role="menuitem"]', text: "Sign out" }) },
    },
    {
      id: "wrap-up",
      title: t("You know your way around", "Anda sudah tahu selok-beloknya"),
      body: t(
        "That is the frame of every HSEMS screen. The Tutorial button at the top left opens the lessons for each area whenever you need them. Press Next to finish.",
        "Itulah rangka setiap skrin HSEMS. Butang Tutorial di kiri atas membuka pelajaran bagi setiap bidang bila-bila masa anda perlukannya. Tekan Seterusnya untuk selesai.",
      ),
      target: '[data-tour="header-tutorial"]',
      check: { kind: "next" },
    },
  ],
};
