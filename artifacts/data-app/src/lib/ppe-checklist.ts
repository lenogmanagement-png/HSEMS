/**
 * The PPE inspection checklist, exactly as it appears on the form —
 * LENOG-ISO-HSE-F28 (rev.1), six sections and forty-three items.
 *
 * This is the single definition of the form: the wizard renders from it and
 * the read-back view labels stored answers from it. Keys are stored in the
 * database against every answer, so they are **append-only** — renaming one
 * orphans the answers already filed under it. Add items, never rename.
 *
 * That rule is why the keys below run out of order and skip numbers. F28
 * replaced an earlier, shorter checklist; where a question survived the
 * revision it kept the key it always had, so the answers filed under it still
 * read back correctly, and where F28 asked something new it got the next free
 * number in its group. The questions F28 dropped are simply absent here —
 * their stored answers are printed by the read-back view's orphan path, so a
 * form filled in before the revision still prints what it was actually given.
 *
 * Consequence worth knowing: the numbers in a key mean nothing beyond "not
 * used before". Read the label, never the key, to know what was asked.
 */

export type PpeChecklistItem = { key: string; label: string };
export type PpeChecklistGroup = {
  key: string;
  title: string;
  items: PpeChecklistItem[];
};

export const PPE_CHECKLIST: PpeChecklistGroup[] = [
  {
    key: "head",
    title: "Head Protection",
    items: [
      { key: "head.5", label: "Is the safety helmet free from wear and tear" },
      { key: "head.6", label: "Chin strap is attached to safety helmet" },
      { key: "head.7", label: "Safety helmet in good condition and properly adjusted." },
      { key: "head.1", label: "Hard hats are worn in areas where there is a risk of head injury" },
      {
        key: "head.8",
        label:
          "Is the safety helmet in good condition and within the manufacturer's recommended service life?",
      },
      { key: "head.4", label: "Maintained per manufacturer's recommendations" },
      { key: "head.9", label: "Head protection needed for replacement" },
    ],
  },
  {
    key: "eye_face",
    title: "Eye Protection",
    items: [
      { key: "eye_face.5", label: "Is safety glass free from wear and tear" },
      { key: "eye_face.6", label: "Eye protection is properly cleaned and maintained." },
      { key: "eye_face.7", label: "Is safety glass used as per requirements (Z87-2+)" },
      { key: "eye_face.2", label: "Side protectors used where flying objects hazard used" },
      { key: "eye_face.3", label: "Filter lenses with appropriate shade number" },
      { key: "eye_face.4", label: "Maintained per manufacturer's recommendations" },
      { key: "eye_face.8", label: "Eye protection needed for replacement" },
    ],
  },
  {
    key: "foot",
    title: "Foot Protection",
    items: [
      { key: "foot.3", label: "Is safety shoe free from wear and tear" },
      { key: "foot.5", label: "The sole of safety shoe is not worn out" },
      { key: "foot.6", label: "Safety shoe is equipped with steal toe cap" },
      { key: "foot.7", label: "Safety shoe is DOSH and SIRIM certified" },
      { key: "foot.8", label: "Safety shoes comply with workplace requirement" },
      { key: "foot.4", label: "Maintained per manufacturer's recommendations" },
      { key: "foot.9", label: "Foot protection needed for replacement" },
    ],
  },
  {
    key: "hands",
    title: "Hands Protection",
    items: [
      { key: "hands.2", label: "Is the hand glove wear and tear" },
      { key: "hands.1", label: "The appropriate type of gloves is used for specific tasks." },
      { key: "hands.3", label: "Maintained per manufacturer's recommendations" },
      { key: "hands.4", label: "Hand protection needed for replacement" },
    ],
  },
  {
    key: "body",
    title: "Body Protection",
    items: [
      {
        key: "body.1",
        label:
          "Is coverall in good condition (no holes, tears, chemical paints, loose thread etc.)",
      },
      { key: "body.2", label: "Coverall worn fit the worker, correct size" },
      { key: "body.3", label: "Company logo (front and back) is properly intact" },
      { key: "body.4", label: "Reflective straps are properly intact" },
      { key: "body.5", label: "Maintained per manufacturer's recommendations" },
      { key: "body.6", label: "Coverall needed for replacement" },
    ],
  },
  {
    key: "other",
    title: "Additional PPE (if necessary)",
    items: [
      {
        key: "other.7",
        label:
          "Hearing protection is available, suitable and in good condition (ear plugs/earmuffs).",
      },
      {
        key: "other.8",
        label: "Respiratory protection is available, clean and in good condition.",
      },
      {
        key: "other.4",
        label: "Correct mask/respirator type is used for the activity (e.g. N95/R95).",
      },
      { key: "other.9", label: "Face shield/welding shield is suitable and in good condition." },
      {
        key: "other.1",
        label:
          "Hot work PPE is complete: welding/face shield, leather gloves, apron and respirator as required.",
      },
      {
        key: "other.10",
        label:
          "Painting PPE is complete: Tyvek/coverall, suitable respirator, chemical gloves and eye protection.",
      },
      { key: "other.2", label: "Fire watcher vest is worn by the designated fire watcher." },
      { key: "other.11", label: "Fall protection is available and suitable for work at height." },
      {
        key: "other.12",
        label: "Body harness, lanyard, hooks and connectors are free from damage.",
      },
      { key: "other.13", label: "Fall protection equipment has valid inspection/tagging." },
      {
        key: "other.14",
        label: "Task-specific PPE required by the PTW/JHA is available and used.",
      },
      { key: "other.15", label: "Additional PPE needed for replacement" },
    ],
  },
];

/** Every item, flattened — for counting and for building a blank answer set. */
export const PPE_CHECKLIST_ITEMS: PpeChecklistItem[] = PPE_CHECKLIST.flatMap(
  (g) => g.items,
);

/** Labels by key, so a stored answer can be read back even after the form grows. */
export const PPE_ITEM_LABELS: Record<string, string> = Object.fromEntries(
  PPE_CHECKLIST_ITEMS.map((i) => [i.key, i.label]),
);

/**
 * Labels for the questions F28 dropped.
 *
 * Answers filed against these still exist and still print — the point of
 * "append-only" is that a form keeps what it was given. Without this map they
 * would print as bare keys like `head.2`, which tells a reader nothing. They
 * are deliberately not in PPE_CHECKLIST, so the wizard never offers them and
 * no new answer can be filed under one.
 */
export const PPE_RETIRED_ITEM_LABELS: Record<string, string> = {
  "head.2": "Is the safety helmet tamper with chemical paint",
  "head.3": "Does the safety helmet harness still usable",
  "eye_face.1": "Eye and face protection appropriate to the hazard used",
  "foot.1": "Appropriate for protection from falling or rolling objects",
  "foot.2": "Appropriate for protection from object piercing the sole",
  "other.3": "Is appropriate mask necessary for this activity?",
  "other.5": "Is the coverall type suitable for activity? (e.g. fire retardant)",
  "other.6": "Coverall maintained per manufacturer's recommendation?",
};

/** The label for any stored key, current or retired. Falls back to the key. */
export function ppeItemLabel(key: string): string {
  return PPE_ITEM_LABELS[key] ?? PPE_RETIRED_ITEM_LABELS[key] ?? key;
}

export type PpeCompliance = "yes" | "no" | "na";

export const PPE_COMPLIANCE_OPTIONS: { value: PpeCompliance; label: string }[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "na", label: "N/A" },
];

/** i, ii, iii… as the paper form numbers its sub-items, up to the twelve F28 needs. */
export function romanise(n: number): string {
  return (
    ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"][n - 1] ??
    String(n)
  );
}

/** 5MB, matching the limit multer enforces on the server. */
export const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024;
