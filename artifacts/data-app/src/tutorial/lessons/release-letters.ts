import type { Lesson } from "../types";
import { dialogText, localToday, rules, t } from "./helpers";

const NEW_LETTER = "releaseLetter.id";
/**
 * The tutorial's one signatory. Defined here, not in the fixture, so the lesson
 * (in the main bundle) never pulls the dummy data in with it.
 */
export const DEMO_APPROVER_ID = 900301;
// "DEMO Worker Ali" in the dummy Manpower Database.
const ALI_ID = 900001;

const transition = (action: string) => ({
  kind: "request" as const,
  method: "POST",
  path: /^\/api\/hse\/release-letters\/\d+\/transition$/,
  validate: (req: { path: string; body?: Record<string, unknown> | null }, memory: Record<string, unknown>) =>
    rules(
      [
        req.path === `/api/hse/release-letters/${String(memory[NEW_LETTER])}/transition`,
        t("Use the letter you just saved.", "Gunakan surat yang baru anda simpan."),
      ],
      [req.body?.action === action, t(`This step is ${action}.`, `Langkah ini ialah ${action}.`)],
    ),
});

/**
 * Release Letters: prepares a letter for one worker, then takes it through
 * submission, approval and issue, where the reference is given out.
 */
export const releaseLettersLesson: Lesson = {
  id: "release-letters",
  module: "hse_admin",
  title: t("Release letters and approval", "Surat pelepasan dan kelulusan"),
  summary: t(
    "Prepare a release letter, submit it, approve it as the signatory, and issue it.",
    "Sediakan surat pelepasan, hantar, luluskan sebagai penandatangan, dan keluarkan.",
  ),
  minutes: 7,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("Four hands, one letter", "Empat langkah, satu surat"),
      body: t(
        "A release letter goes Draft, Pending Approval, Approved, Issued. The signatory named on it approves it from their own linked account, and an HSE super admin issues it. Once issued it is locked for good.",
        "Surat pelepasan bergerak Draft, Pending Approval, Approved, Issued. Penandatangan yang dinamakan meluluskannya dari akaun sendiri yang dipautkan, dan super admin HSE mengeluarkannya. Selepas dikeluarkan ia dikunci selama-lamanya.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-release",
      title: t("Open Release Letters", "Buka Release Letters"),
      body: t("Open HSE Admin in the sidebar, then Release Letters.", "Buka HSE Admin di bar sisi, kemudian Release Letters."),
      target: ['[data-tour="nav:/hse/release-letters"]', '[data-tour="nav-group:HSE Admin"]'],
      check: { kind: "route", path: /^\/hse\/release-letters\/?$/ },
    },
    {
      id: "new-letter",
      title: t("Start a letter", "Mulakan surat"),
      body: t("Click New Release Letter.", "Klik New Release Letter."),
      target: { selector: "button", text: "New Release Letter" },
      page: "/hse/release-letters",
      check: { kind: "dom", test: () => /Document Signatory Name/.test(dialogText()) },
    },
    {
      id: "pick-person",
      title: t("Pick the worker", "Pilih pekerja"),
      body: t(
        "In row 1 of the personnel table, click Select manpower and choose DEMO Worker Ali. Picking from the Manpower Database copies the name, IC and position exactly as registered.",
        "Pada baris 1 jadual personel, klik Select manpower dan pilih DEMO Worker Ali. Memilih dari Manpower Database menyalin nama, IC dan jawatan tepat seperti didaftarkan.",
      ),
      target: { selector: "button", text: "Select manpower" },
      page: "/hse/release-letters",
      check: {
        kind: "dom",
        test: () =>
          document.querySelector<HTMLInputElement>('input[aria-label="Full Name 1"]')?.value === "DEMO Worker Ali" &&
          !/Select from Manpower Database/.test(dialogText()),
      },
    },
    {
      id: "save-draft",
      title: t("Fill in and save", "Isi dan simpan"),
      body: t(
        "Leave Running Number blank. Letter Date and Effective Date: today. Effective Period: 14 days. Document Signatory: DEMO Approver Aisyah. Then click Save Draft.",
        "Biarkan Running Number kosong. Letter Date dan Effective Date: hari ini. Effective Period: 14 hari. Document Signatory: DEMO Approver Aisyah. Kemudian klik Save Draft.",
      ),
      target: { selector: "button", text: "Save Draft" },
      page: "/hse/release-letters",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/release-letters$/,
        validate: (req) => {
          const b = req.body ?? {};
          const people = (b.manpower as { sourceId: number | null }[] | undefined) ?? [];
          return rules(
            [!String(b.runningNumber ?? "").trim(), t("Leave Running Number blank: HSEMS numbers the letter.", "Biarkan Running Number kosong: HSEMS menomborkan surat.")],
            [b.letterDate === localToday(), t("Letter Date should be today.", "Letter Date sepatutnya hari ini.")],
            [b.effectiveDate === localToday(), t("Effective Date should be today.", "Effective Date sepatutnya hari ini.")],
            [Number(b.effectivePeriodDays) === 14, t("Effective Period is 14 days.", "Effective Period ialah 14 hari.")],
            [b.approverRecordId === DEMO_APPROVER_ID, t("Choose DEMO Approver Aisyah as signatory.", "Pilih DEMO Approver Aisyah sebagai penandatangan.")],
            [
              people.length === 1 && people[0].sourceId === ALI_ID,
              t("One person only: DEMO Worker Ali, picked from the Manpower Database.", "Seorang sahaja: DEMO Worker Ali, dipilih dari Manpower Database."),
            ],
          );
        },
        onPass: (_req, res, memory) => {
          memory[NEW_LETTER] = (res as { id: number }).id;
        },
      },
      answer: t(
        "Running Number blank, today, today, 14, DEMO Approver Aisyah, DEMO Worker Ali in row 1.",
        "Running Number kosong, hari ini, hari ini, 14, DEMO Approver Aisyah, DEMO Worker Ali di baris 1.",
      ),
    },
    {
      id: "read-expiry",
      title: t("Read the expiry", "Baca tarikh luput"),
      body: t(
        "Look at Calculated Validity Expiry. If a letter took effect on 1 March for 14 days, when would it expire?",
        "Lihat Calculated Validity Expiry. Jika surat berkuat kuasa pada 1 Mac selama 14 hari, bilakah ia luput?",
      ),
      page: "/hse/release-letters",
      check: {
        kind: "choice",
        options: [t("14 March", "14 Mac"), t("15 March", "15 Mac"), t("1 April", "1 April")],
        correct: 0,
        why: t(
          "The effective date counts as day one, so 14 days from 1 March ends on 14 March.",
          "Tarikh berkuat kuasa dikira hari pertama, jadi 14 hari dari 1 Mac berakhir pada 14 Mac.",
        ),
      },
      answer: t("14 March.", "14 Mac."),
    },
    {
      id: "submit",
      title: t("Submit for approval", "Hantar untuk kelulusan"),
      body: t("Click Submit saved draft, then Confirm.", "Klik Submit saved draft, kemudian Confirm."),
      target: [{ selector: "button", text: "Confirm" }, { selector: "button", text: "Submit saved draft" }],
      page: "/hse/release-letters",
      check: transition("submit"),
    },
    {
      id: "approve",
      title: t("Approve as the signatory", "Luluskan sebagai penandatangan"),
      body: t(
        "In this tutorial your account is the one linked to DEMO Approver Aisyah, so Approve is open to you. Click Approve, then Confirm.",
        "Dalam tutorial ini akaun anda dipautkan kepada DEMO Approver Aisyah, jadi Approve dibuka untuk anda. Klik Approve, kemudian Confirm.",
      ),
      target: [{ selector: "button", text: "Confirm" }, 'button[aria-describedby="release-approval-reason"]'],
      page: "/hse/release-letters",
      check: transition("approve"),
    },
    {
      id: "who-approves",
      title: t("Who may approve", "Siapa boleh meluluskan"),
      body: t(
        "On a real letter, who can press Approve?",
        "Pada surat sebenar, siapa yang boleh menekan Approve?",
      ),
      check: {
        kind: "choice",
        options: [
          t("Anyone with HSE access", "Sesiapa yang ada akses HSE"),
          t("Only the person who prepared the letter", "Hanya orang yang menyediakan surat"),
          t("The account linked to the chosen signatory", "Akaun yang dipautkan kepada penandatangan dipilih"),
        ],
        correct: 2,
        why: t(
          "Approval belongs to the signatory printed on the letter, through the account linked in Approver Settings. A system super admin can approve on their behalf, and the audit history records it as an override.",
          "Kelulusan milik penandatangan yang dicetak pada surat, melalui akaun yang dipautkan dalam Approver Settings. Super admin sistem boleh meluluskan bagi pihak mereka, dan sejarah audit merekodkannya sebagai pengecualian.",
        ),
      },
      answer: t("The account linked to the chosen signatory.", "Akaun yang dipautkan kepada penandatangan dipilih."),
    },
    {
      id: "issue",
      title: t("Issue the letter", "Keluarkan surat"),
      body: t(
        "Click Issue Letter. Issuing applies the signatory's handwritten signature, so HSEMS asks for the written permission behind it. Reference: DEMO-AUTH-001. Tick the box, then Confirm.",
        "Klik Issue Letter. Pengeluaran meletakkan tandatangan penandatangan, jadi HSEMS meminta kebenaran bertulis di sebaliknya. Rujukan: DEMO-AUTH-001. Tandakan kotak, kemudian Confirm.",
      ),
      target: [{ selector: "button", text: "Confirm" }, { selector: "button", text: "Issue Letter" }],
      page: "/hse/release-letters",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/release-letters\/\d+\/transition$/,
        validate: (req, memory) => {
          const b = req.body ?? {};
          const auth = (b.signatureAuthorization ?? {}) as { reference?: string; confirmed?: boolean };
          return rules(
            [
              req.path === `/api/hse/release-letters/${String(memory[NEW_LETTER])}/transition`,
              t("Use the letter you just saved.", "Gunakan surat yang baru anda simpan."),
            ],
            [b.action === "issue", t("This step is issue.", "Langkah ini ialah issue.")],
            [String(auth.reference ?? "").trim().toUpperCase() === "DEMO-AUTH-001", t("The authorization reference is DEMO-AUTH-001.", "Rujukan kebenaran ialah DEMO-AUTH-001.")],
          );
        },
      },
      answer: t("Issue Letter, DEMO-AUTH-001, tick the box, Confirm.", "Issue Letter, DEMO-AUTH-001, tandakan kotak, Confirm."),
    },
    {
      id: "read-reference",
      title: t("Read the reference", "Baca rujukan"),
      body: t(
        "The letter's title now shows its reference. When did HSEMS give it that number?",
        "Tajuk surat kini menunjukkan rujukannya. Bilakah HSEMS memberikan nombor itu?",
      ),
      page: "/hse/release-letters",
      check: {
        kind: "choice",
        options: [
          t("When the draft was saved", "Semasa draf disimpan"),
          t("When it was approved", "Semasa ia diluluskan"),
          t("When it was issued", "Semasa ia dikeluarkan"),
        ],
        correct: 2,
        why: t(
          "With Running Number left blank, the next number in the monthly sequence is given out at issue, so drafts that never go out use up no numbers. A number once issued is never reused, even if the letter is later voided.",
          "Jika Running Number dibiarkan kosong, nombor seterusnya dalam turutan bulanan diberikan semasa pengeluaran, jadi draf yang tidak dikeluarkan tidak menggunakan nombor. Nombor yang telah dikeluarkan tidak digunakan semula, walaupun surat itu dibatalkan kemudian.",
        ),
      },
      answer: t("When it was issued.", "Semasa ia dikeluarkan."),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "An issued letter can be downloaded or printed, and only voided, with a reason, never edited. Before approval, Return to Draft sends it back for changes. Press Next to finish.",
        "Surat yang dikeluarkan boleh dimuat turun atau dicetak, dan hanya boleh dibatalkan dengan sebab, tidak boleh disunting. Sebelum kelulusan, Return to Draft menghantarnya semula untuk pindaan. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
