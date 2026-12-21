import { EMPTY_NUTRIENTS } from "../types/nutrition";
import type {
  ConfidenceTier,
  LineReport,
  NutrientKey,
  NutrientResult,
  RecipeLineInput,
  RecipeNutritionResult,
} from "../types/recipe-nutritions";

// Pure recipe-nutrition arithmetic (no DB). Rules:
//  - null is "not measured", never zero: a nutrient with no measured contributor stays null.
//  - Coverage is by grams, so a missing 5 g of salt costs less than a missing 200 g of mutton.
//  - A summed dish is tier 3 even when every ingredient is tier 1 (it is a calculation).
//  - No cooking retention and no frying-oil absorption unless the caller passes them, and
//    whatever is applied (or not) is written into `assumptions`.

const KEYS = Object.keys(EMPTY_NUTRIENTS) as NutrientKey[];

export interface RecipeOptions {
  servings?: number;
  /**
   * Fraction of each nutrient that survives cooking (0 < f <= 1), applied to the whole recipe.
   * No default values are shipped: retention factors need a cited source (USDA Release 6 plus an
   * Indian supplement) that is not built yet.
   */
  retention?: Partial<Record<NutrientKey, number>>;
}

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function computeRecipeNutrition(
  lines: RecipeLineInput[],
  options: RecipeOptions = {},
): RecipeNutritionResult {
  const servings = options.servings ?? 1;
  if (!(servings > 0) || !Number.isFinite(servings))
    throw new Error("servings must be > 0");
  for (const [k, f] of Object.entries(options.retention ?? {})) {
    if (!(typeof f === "number" && f > 0 && f <= 1))
      throw new Error(`retention for ${k} must be in (0, 1]`);
  }

  const reports: LineReport[] = [];
  let knownGrams = 0;
  let countedGrams = 0;

  const counted = lines.filter(
    (l) =>
      l.status === "resolved" &&
      l.ingredient !== null &&
      l.grams !== null &&
      l.grams > 0,
  );
  for (const l of lines) {
    const ok = counted.includes(l);
    if (l.grams !== null && l.grams > 0) knownGrams += l.grams;
    if (ok) countedGrams += l.grams!;
    reports.push({
      line: l.line,
      status: l.status,
      grams: l.grams,
      counted: ok,
      matched: l.ingredient?.canonical_name ?? null,
      note: ok
        ? l.note
        : (l.note ?? (l.status !== "resolved" ? l.status : "weight unknown")),
    });
  }

  const total = {} as Record<NutrientKey, NutrientResult>;
  for (const key of KEYS) {
    let sum = 0;
    let measuredGrams = 0;
    const sources: string[] = [];
    let maxTier: ConfidenceTier = 1;
    let contributors = 0;
    for (const l of counted) {
      const per100 = l.ingredient!.per_100g[key];
      if (per100 === null || per100 === undefined) continue;
      sum += (l.grams! * per100) / 100;
      measuredGrams += l.grams!;
      contributors++;
      sources.push(`${l.ingredient!.source}:${l.ingredient!.source_id}`);
      if (l.ingredient!.tier > maxTier) maxTier = l.ingredient!.tier;
    }
    const retention = options.retention?.[key];
    const value = contributors === 0 ? null : round(sum * (retention ?? 1));
    const coverage = knownGrams > 0 ? round(measuredGrams / knownGrams) : 0;
    total[key] = {
      value,
      tier:
        contributors === 0
          ? null
          : contributors === 1 && counted.length === 1
            ? maxTier
            : (Math.max(3, maxTier) as ConfidenceTier),
      sources: [...new Set(sources)],
      coverage,
      is_lower_bound: value !== null && coverage < 1,
    };
  }

  const per_serving = {} as Record<NutrientKey, NutrientResult>;
  for (const key of KEYS) {
    const t = total[key];
    per_serving[key] = {
      ...t,
      value: t.value === null ? null : round(t.value / servings),
    };
  }

  const assumptions: string[] = [];
  const ret = Object.keys(options.retention ?? {});
  assumptions.push(
    ret.length
      ? `Cooking retention applied to: ${ret.join(", ")}. All other nutrients use raw-ingredient values.`
      : "Raw-ingredient values; no cooking losses applied.",
  );
  assumptions.push(
    "No oil or ghee absorbed during frying is added unless it is listed as an ingredient.",
  );
  if (counted.length < lines.length) {
    assumptions.push(
      `${lines.length - counted.length} of ${lines.length} lines were not counted (see lines).`,
    );
  }

  return {
    servings,
    total,
    per_serving,
    lines: reports,
    counted_grams: round(countedGrams),
    known_grams: round(knownGrams),
    partial: counted.length < lines.length,
    assumptions,
  };
}
