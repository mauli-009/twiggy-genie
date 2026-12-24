import type { Diet, Dish, GuardrailCode, Restaurant, UserProfile } from "./types.js";

export const HIGH_VALUE_THRESHOLD_INR = 2000;

export function normalizeAllergen(value: string): string {
  const v = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const aliases: Record<string, string> = {
    peanuts: "peanut",
    groundnut: "peanut",
    groundnuts: "peanut",
    nuts: "tree_nut",
    tree_nuts: "tree_nut",
    cashew: "tree_nut",
    almond: "tree_nut",
    milk: "dairy",
    lactose: "dairy",
    cheese: "dairy",
    paneer: "dairy",
    wheat: "gluten",
    soya: "soy",
    eggs: "egg",
    prawn: "shellfish",
    prawns: "shellfish",
    shrimp: "shellfish",
    crab: "shellfish",
    seafood: "shellfish",
  };
  return aliases[v] ?? v;
}

export function isDietAllowed(diet: Diet, dish: Pick<Dish, "veg_type" | "jain_friendly">): boolean {
  switch (diet) {
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly === true;
    case "veg":
      return dish.veg_type === "veg";
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "nonveg":
      return true;
    default:
      return false;
  }
}

export function findAllergenConflicts(
  userAllergens: string[],
  dishAllergens: string[]
): string[] {
  const blocked = new Set(userAllergens.map(normalizeAllergen));
  return dishAllergens
    .map(normalizeAllergen)
    .filter((a) => blocked.has(a));
}

export interface GuardrailCheckResult {
  allowed: boolean;
  code?: GuardrailCode;
  reasons: string[];
  conflicting_allergens: string[];
}

/**
 * Deterministic code-level guardrail check evaluated on every add_to_cart,
 * preview_order, and place_order call — never trusting the LLM prompt alone.
 */
export function evaluateDishGuardrails(
  user: Pick<UserProfile, "diet" | "allergens">,
  restaurant: Pick<Restaurant, "id" | "name" | "is_open">,
  dish: Pick<Dish, "id" | "name" | "veg_type" | "jain_friendly" | "allergens">
): GuardrailCheckResult {
  const reasons: string[] = [];
  let code: GuardrailCode | undefined;

  if (!restaurant.is_open) {
    reasons.push(`${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`);
    code = "RESTAURANT_CLOSED";
  }

  const conflictingAllergens = findAllergenConflicts(user.allergens, dish.allergens);
  if (conflictingAllergens.length > 0) {
    reasons.push(
      `Dish "${dish.name}" (${dish.id}) contains allergen(s) blocked by your profile: ${conflictingAllergens.join(", ")}.`
    );
    code = code ?? "ALLERGEN_VIOLATION";
  }

  if (!isDietAllowed(user.diet, dish)) {
    const label =
      user.diet === "jain"
        ? `not Jain-friendly (veg_type=${dish.veg_type}, jain_friendly=${dish.jain_friendly})`
        : `incompatible with "${user.diet}" diet (veg_type=${dish.veg_type})`;
    reasons.push(`Dish "${dish.name}" (${dish.id}) is ${label}.`);
    code = code ?? "DIET_VIOLATION";
  }

  return {
    allowed: reasons.length === 0,
    code,
    reasons,
    conflicting_allergens: conflictingAllergens,
  };
}

export function isHighValueOrder(total: number, threshold = HIGH_VALUE_THRESHOLD_INR): boolean {
  return total > threshold;
}
