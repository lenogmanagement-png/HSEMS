/**
 * The PPE catalogue's standing items, as HSE buys them.
 *
 * This is a *picker*, not the catalogue itself. Registering an item still
 * writes a row to `hse_ppe_items` — this only stops the same helmet being
 * typed in as "helmet white", "Safety Helmet (White)" and "S/Helmet - wht",
 * which is what makes stock figures for one item split across three.
 *
 * Anything not listed here is still registered by hand (the "Other" path in
 * the dialog), so the list can lag reality without blocking anyone. Adding to
 * it later is safe: it changes what the dialog offers, never what is stored.
 */

export type PpePreset = {
  category: string;
  /** Colours or types within the category. Empty when there is only one. */
  variants: string[];
  /** Sizes this category is bought in. Empty when it is one-size. */
  sizes: string[];
  /** How stock is counted — gloves come in pairs, plugs by the box. */
  unit: "pcs" | "pair" | "box";
};

export const GLOVE_SIZES = ["M", "L", "XL"];
export const COVERALL_SIZES = [
  "XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL",
];

export const PPE_PRESETS: PpePreset[] = [
  {
    category: "Safety Helmet",
    variants: ["White", "Yellow", "Blue", "Red"],
    sizes: [],
    unit: "pcs",
  },
  {
    category: "Coverall",
    variants: ["Dark Green", "Yellow"],
    sizes: COVERALL_SIZES,
    unit: "pcs",
  },
  { category: "Safety Spec", variants: [], sizes: [], unit: "pcs" },
  { category: "Ear Plug", variants: [], sizes: [], unit: "box" },
  {
    category: "Hand Glove",
    // Only two of these are sized in practice, but the sizes are offered for
    // the whole category rather than per variant: a size is optional, and a
    // per-variant rule here would be a second place to keep in step with how
    // the store actually buys them.
    variants: [
      "Anti Cut Resistance",
      "Chemical",
      "Impact",
      "Welding",
      "Semi Leather",
      "Full Leather",
    ],
    sizes: GLOVE_SIZES,
    unit: "pair",
  },
  {
    category: "Respirator",
    variants: ["N95", "R95"],
    sizes: [],
    unit: "pcs",
  },
];

/**
 * The shelf label: category, then variant, then size in brackets. One
 * function so the name a preset produces is identical every time, and an item
 * registered today matches one registered next year.
 */
export function ppeItemName(parts: {
  category: string;
  variant?: string | null;
  size?: string | null;
}): string {
  const base = [parts.category.trim(), parts.variant?.trim()]
    .filter(Boolean)
    .join(" — ");
  const size = parts.size?.trim();
  return size ? `${base} (${size})` : base;
}
