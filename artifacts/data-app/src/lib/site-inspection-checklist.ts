/**
 * The site inspection checklist, exactly as it appears on the form.
 *
 * Same contract as the PPE checklist: this is the single definition the
 * wizard, the read-back view and the printed report all work from, and the
 * keys are stored against every answer, so they are **append-only** — renaming
 * one orphans the answers already filed under it.
 */

export type SiteChecklistItem = { key: string; label: string };
export type SiteChecklistGroup = {
  key: string;
  title: string;
  items: SiteChecklistItem[];
};

export const SITE_CHECKLIST: SiteChecklistGroup[] = [
  {
    key: "worksite",
    title: "Worksite Condition",
    items: [
      { key: "worksite.1", label: "No obstacle on the pathway" },
      { key: "worksite.2", label: "Housekeeping is being conduct (e.g. before, during, after)" },
      { key: "worksite.3", label: "Safe working environment (free from hazard)" },
      { key: "worksite.4", label: "Signage and barricade properly located" },
    ],
  },
  {
    key: "ptw",
    title: "Permit To Work",
    items: [
      { key: "ptw.1", label: "Specific work description?" },
      { key: "ptw.2", label: "JHA Toolbox Meeting conducted and attendance filled up?" },
      { key: "ptw.3", label: "All those supporting document/certificates are valid to use?" },
      { key: "ptw.4", label: "Person in charge available at site?" },
    ],
  },
  {
    key: "ppe",
    title: "Personal Protective Equipment (PPE)",
    items: [
      { key: "ppe.1", label: "Mandatory PPE worn by the workers?" },
      { key: "ppe.2", label: "PPE in good condition and safe to use?" },
      { key: "ppe.3", label: "Follow as in PTW requirement?" },
    ],
  },
  {
    key: "tools",
    title: "Tools and Equipment",
    items: [
      { key: "tools.1", label: "Proper tools and equipment for specific job" },
      { key: "tools.2", label: "Valid inspection tools and equipment tagging?" },
    ],
  },
  {
    key: "emergency",
    title: "Emergency Response / First Aid",
    items: [
      { key: "emergency.1", label: "Workers aware of the first aid location and clearly identified" },
      { key: "emergency.2", label: "First aid box adequately stocked" },
      { key: "emergency.3", label: "Are the adequate first aid box personnel clearly identified for contact?" },
      { key: "emergency.4", label: "Fire extinguisher available at the work site (Hot work activity)" },
      { key: "emergency.5", label: "Fire extinguisher inspected and well maintain?" },
    ],
  },
  {
    key: "vehicle",
    title: "Vehicle",
    items: [
      { key: "vehicle.1", label: "Follow the speed limit 23 km/h?" },
      { key: "vehicle.2", label: "Not using walkie-talkie or any communication device while driving" },
      { key: "vehicle.3", label: "Wearing safety belt" },
      { key: "vehicle.4", label: "Is the vehicle inspected and well maintained?" },
    ],
  },
];

export const SITE_CHECKLIST_ITEMS: SiteChecklistItem[] = SITE_CHECKLIST.flatMap(
  (g) => g.items,
);

export const SITE_ITEM_LABELS: Record<string, string> = Object.fromEntries(
  SITE_CHECKLIST_ITEMS.map((i) => [i.key, i.label]),
);

export const SITE_FINDING_STATUSES = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
];

/** Two per half of a finding — the form has two slots for each. */
export const MAX_FINDING_PHOTOS = 2;
