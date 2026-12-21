import type { CanonicalNutrients } from "./nutrition";

// Stage 3: recipe-level nutrition. Same shape whether the numbers come from our own
// ingredient engine (this file's core) or, later, a Spoonacular-backed implementation
// (computed and displayed, never stored).

/** 1 lab-verified, 2 package label, 3 algorithmic sum, 4 estimated. */
export type ConfidenceTier = 1 | 2 | 3 | 4;

export type NutrientKey = keyof CanonicalNutrients;

export interface NutrientResult {
  /** Sum over the lines that have this nutrient measured. Null (never 0) when none do. */
  value: number | null;
  tier: ConfidenceTier | null;
  /** "source:source_id" of every ingredient that contributed. */
  sources: string[];
  /** 0..1: share of the recipe's known grams whose ingredient has this nutrient measured. */
  coverage: number;
  /** True when coverage < 1: the value is a floor, not the full amount. */
  is_lower_bound: boolean;
}

export interface RecipeLineInput {
  line: string;
  /** Grams of the food as measured; null when the quantity could not be converted. */
  grams: number | null;
  status: "resolved" | "ambiguous" | "unresolved";
  ingredient: {
    source: string;
    source_id: string;
    canonical_name: string;
    tier: ConfidenceTier;
    per_100g: CanonicalNutrients;
  } | null;
  /** Why a line was not counted, for the UI. */
  note?: string;
}

export interface LineReport {
  line: string;
  status: RecipeLineInput["status"];
  grams: number | null;
  counted: boolean;
  matched: string | null; // canonical name of the ingredient used
  note?: string;
}

export interface RecipeNutritionResult {
  servings: number;
  total: Record<NutrientKey, NutrientResult>;
  per_serving: Record<NutrientKey, NutrientResult>;
  lines: LineReport[];
  /** Grams of lines that were actually counted, and of all lines with a known weight. */
  counted_grams: number;
  known_grams: number;
  /** True if any line was left out (ambiguous, unresolved, or weight unknown). */
  partial: boolean;
  /** Plain-language statements of what was and was not applied. Show these to the user. */
  assumptions: string[];
}
