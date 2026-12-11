import type { Lesson } from "../types";
import { dialogText, localToday, norm, rules, t } from "./helpers";

// "Ear Plug" in the dummy catalogue: 10 boxes on hand, reorder at 8, minimum 5.
const EAR_PLUG_ID = 900004;

/**
 * PPE Management: issues PPE to a worker, watches the stock fall to its
 * reorder level, then records the delivery that tops it up.
 */
export const ppeLesson: Lesson = {
  id: "ppe",
  module: "hse_admin",
  title: t("PPE stock, issue and receipt", "Stok, pengeluaran dan penerimaan PPE"),
  summary: t(
    "Issue PPE to a worker, read the reorder warning, and record new stock.",
    "Keluarkan PPE kepada pekerja, baca amaran pesanan semula, dan rekod stok baharu.",
  ),
  minutes: 6,
  startPath: "/hse/dashboard",
  steps: [
    {
      id: "intro",
      title: t("Stock is worked out", "Stok dikira"),
      body: t(
        "Nobody types a stock figure in HSEMS. On hand is everything received, less everything issued, plus any adjustment. Each item has a reorder level and a minimum that raise the warnings.",
        "Tiada siapa menaip angka stok dalam HSEMS. Stok di tangan ialah semua yang diterima, tolak semua yang dikeluarkan, tambah sebarang pelarasan. Setiap item mempunyai paras pesanan semula dan minimum yang menimbulkan amaran.",
      ),
      check: { kind: "next" },
    },
    {
      id: "open-ppe",
      title: t("Open PPE Management", "Buka PPE Management"),
      body: t("Open HSE Admin in the sidebar, then PPE Management.", "Buka HSE Admin di bar sisi, kemudian PPE Management."),
      target: ['[data-tour="nav:/hse/ppe"]', '[data-tour="nav-group:HSE Admin"]'],
      check: { kind: "route", path: /^\/hse\/ppe\/?$/ },
    },
    {
      id: "new-issue",
      title: t("Issue PPE", "Keluarkan PPE"),
      body: t("Click Issue PPE.", "Klik Issue PPE."),
      target: { selector: "button", text: "Issue PPE" },
      page: "/hse/ppe",
      check: { kind: "dom", test: () => /Items taken/.test(dialogText()) },
    },
    {
      id: "save-issue",
      title: t("Hand out ear plugs", "Serahkan penyumbat telinga"),
      body: t(
        "DEMO Worker Chong (NRIC 900101-01-0003) is starting work near the compressors. Name and NRIC as given, date today, issued by your name. Item taken: Ear Plug, quantity 3. Then click Issue.",
        "DEMO Worker Chong (NRIC 900101-01-0003) mula bekerja berhampiran pemampat. Nama dan NRIC seperti diberi, tarikh hari ini, dikeluarkan oleh nama anda. Item: Ear Plug, kuantiti 3. Kemudian klik Issue.",
      ),
      page: "/hse/ppe",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/ppe\/issuance\/batch$/,
        validate: (req) => {
          const b = req.body ?? {};
          const lines = (b.lines as { itemId: number; quantity: number }[] | undefined) ?? [];
          return rules(
            [norm(b.holderName).includes("CHONG"), t("The name is DEMO Worker Chong.", "Namanya DEMO Worker Chong.")],
            [String(b.nric ?? "").trim() === "900101-01-0003", t("NRIC should be 900101-01-0003.", "NRIC sepatutnya 900101-01-0003.")],
            [b.issuedDate === localToday(), t("The date should be today.", "Tarikh sepatutnya hari ini.")],
            [!!String(b.issuedBy ?? "").trim(), t("Fill in Issued by with your name.", "Isi Issued by dengan nama anda.")],
            [
              lines.length === 1 && Number(lines[0].itemId) === EAR_PLUG_ID,
              t("Issue one item only: Ear Plug.", "Keluarkan satu item sahaja: Ear Plug."),
            ],
            [lines.length === 1 && Number(lines[0].quantity) === 3, t("The quantity is 3.", "Kuantitinya 3.")],
          );
        },
      },
      answer: t(
        "DEMO Worker Chong, 900101-01-0003, today, your name, Ear Plug x 3.",
        "DEMO Worker Chong, 900101-01-0003, hari ini, nama anda, Ear Plug x 3.",
      ),
    },
    {
      id: "read-reorder",
      title: t("Read the warning", "Baca amaran"),
      body: t(
        "Ear Plug is down from 10 boxes to 7. Look at the cards at the top. Which one counts it now?",
        "Ear Plug turun dari 10 kotak kepada 7. Lihat kad di atas. Kad manakah yang mengiranya sekarang?",
      ),
      page: "/hse/ppe",
      check: {
        kind: "choice",
        options: [t("Critical", "Critical"), t("Reorder", "Reorder"), t("Neither", "Tiada")],
        correct: 1,
        why: t(
          "7 is at or below its reorder level of 8 but still above its minimum of 5, so it counts as Reorder. At 5 or less it would be Critical.",
          "7 berada pada atau di bawah paras pesanan semula 8 tetapi masih melebihi minimum 5, jadi ia dikira Reorder. Pada 5 atau kurang ia menjadi Critical.",
        ),
      },
      answer: t("Reorder.", "Reorder."),
    },
    {
      id: "new-receipt",
      title: t("Record the delivery", "Rekod penghantaran"),
      body: t("The new ear plugs have arrived. Click Record Receipt.", "Penyumbat telinga baharu telah tiba. Klik Record Receipt."),
      target: { selector: "button", text: "Record Receipt" },
      page: "/hse/ppe",
      check: { kind: "dom", test: () => /Record Stock Receipt/.test(dialogText()) },
    },
    {
      id: "save-receipt",
      title: t("Top up the stock", "Tambah stok"),
      body: t(
        "Item: Ear Plug. Quantity: 20. Received date: today. Supplier: Demo Safety Supplies. Then click Record.",
        "Item: Ear Plug. Kuantiti: 20. Tarikh diterima: hari ini. Pembekal: Demo Safety Supplies. Kemudian klik Record.",
      ),
      page: "/hse/ppe",
      check: {
        kind: "request",
        method: "POST",
        path: /^\/api\/hse\/ppe\/receipts$/,
        validate: (req) => {
          const b = req.body ?? {};
          return rules(
            [Number(b.itemId) === EAR_PLUG_ID, t("The item is Ear Plug.", "Itemnya Ear Plug.")],
            [Number(b.quantity) === 20, t("The quantity is 20.", "Kuantitinya 20.")],
            [b.receivedDate === localToday(), t("The received date should be today.", "Tarikh diterima sepatutnya hari ini.")],
            [norm(b.supplier).includes("DEMO SAFETY"), t("Supplier should be Demo Safety Supplies.", "Pembekal sepatutnya Demo Safety Supplies.")],
          );
        },
      },
      answer: t("Ear Plug, 20, today, Demo Safety Supplies.", "Ear Plug, 20, hari ini, Demo Safety Supplies."),
    },
    {
      id: "read-on-hand",
      title: t("Read the total", "Baca jumlah"),
      body: t(
        "Before you started, Total On Hand was 234. What does it show now?",
        "Sebelum anda mula, Total On Hand ialah 234. Apakah yang ditunjukkan sekarang?",
      ),
      page: "/hse/ppe",
      check: {
        kind: "choice",
        options: [t("234", "234"), t("251", "251"), t("254", "254"), t("257", "257")],
        correct: 1,
        why: t(
          "234, less the 3 you issued, plus the 20 received: 251. Ear Plug is back to 27 boxes and off the Reorder card.",
          "234, tolak 3 yang anda keluarkan, tambah 20 yang diterima: 251. Ear Plug kembali kepada 27 kotak dan keluar dari kad Reorder.",
        ),
      },
      answer: t("251.", "251."),
    },
    {
      id: "wrap-up",
      title: t("Done", "Selesai"),
      body: t(
        "The Issuance Register tab lists who holds what. When PPE comes back, use Record Return on that row so the person's holding is closed. Press Next to finish.",
        "Tab Issuance Register menyenaraikan siapa memegang apa. Apabila PPE dipulangkan, gunakan Record Return pada baris itu supaya pegangan orang itu ditutup. Tekan Seterusnya untuk selesai.",
      ),
      check: { kind: "next" },
    },
  ],
};
