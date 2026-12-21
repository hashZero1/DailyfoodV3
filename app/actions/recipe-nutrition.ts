import "server-only";
import { createClient } from "@supabase/supabase-js";
import {
  computeRecipeNutrition,
  type RecipeOptions,
} from "../../lib/recipe-nutrition-core";
import type {
  RecipeLineInput,
  RecipeNutritionResult,
} from "../../types/recipe-nutritions";
import { resolveIngredient } from "@/lib/ingredients";
import { CanonicalNutrients } from "@/types/nutrition";
import { normalizeUnit, toGrams } from "./unit-conversion";

export * from "../../lib/recipe-nutrition-core";

// Stage 3, own-engine implementation: free-text lines -> resolved ingredients -> grams -> totals.
// Lines that are ambiguous, unresolved or have no convertible weight are reported and excluded,
// never guessed. A Spoonacular-backed implementation can return the same RecipeNutritionResult.

const MASS_UNITS = new Set(["g", "kg", "mg"]);

export async function resolveRecipeNutrition(
  lines: string[],
  options: RecipeOptions = {},
): Promise<RecipeNutritionResult> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const inputs: RecipeLineInput[] = [];
  for (const line of lines) {
    const { parsed, outcome } = await resolveIngredient(line);
    // "2 eggs", "1 onion": a bare count means pieces.
    const unit = parsed.unit ?? (parsed.quantity !== null ? "piece" : null);

    if (outcome.status !== "resolved") {
      // Mass units need no ingredient, so the weight still counts toward coverage.
      let grams: number | null = null;
      if (
        parsed.quantity !== null &&
        unit &&
        MASS_UNITS.has(normalizeUnit(unit))
      ) {
        const r = await toGrams({ quantity: parsed.quantity, unit });
        grams = r.ok ? r.grams : null;
      }
      inputs.push({
        line,
        grams,
        status: outcome.status,
        ingredient: null,
        note:
          outcome.status === "ambiguous"
            ? "ambiguous: needs a choice"
            : `unresolved (${outcome.reason})`,
      });
      continue;
    }

    const c = outcome.match.candidate;
    let grams: number | null = null;
    let note = outcome.default_note;
    if (parsed.quantity !== null && !parsed.quantity_is_range && unit) {
      const r = await toGrams({
        quantity: parsed.quantity,
        unit,
        ingredientId: c.id ?? null,
        foodGroup: c.food_group ?? null,
        state: parsed.state ?? undefined,
      });
      if (r.ok) grams = r.grams;
      else note = `no weight: ${r.reason}`;
    } else note = "no usable quantity";

    const { data } = await supabase
      .from("ingredients")
      .select("per_100g")
      .eq("source", c.source)
      .eq("source_id", c.source_id)
      .maybeSingle();

    inputs.push({
      line,
      grams,
      status: "resolved",
      ingredient: data
        ? {
            source: c.source,
            source_id: c.source_id,
            canonical_name: c.canonical_name,
            tier: 1,
            per_100g: data.per_100g as CanonicalNutrients,
          }
        : null,
      note,
    });
  }
  return computeRecipeNutrition(inputs, options);
}
