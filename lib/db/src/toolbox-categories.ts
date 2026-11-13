/** Stable stored values: retain the existing contract/freelance records and API field. */
export const MANPOWER_TYPES = [
  "contract",
  "freelance",
  "visitor",
  "client",
  "lenog_management",
  "lenog_staff",
] as const;
export type ManpowerType = (typeof MANPOWER_TYPES)[number];

export const MANPOWER_TYPE_LABELS: Record<ManpowerType, string> = {
  contract: "Contract Manpower",
  freelance: "Freelance",
  visitor: "Visitor",
  client: "Client",
  lenog_management: "LENOG Management",
  lenog_staff: "LENOG Staff",
};

export function countToolboxCategories(
  attendees: readonly { manpowerType: string }[],
) {
  return MANPOWER_TYPES.map((value) => ({
    value,
    label: MANPOWER_TYPE_LABELS[value],
    count: attendees.filter((attendee) => attendee.manpowerType === value)
      .length,
  }));
}
