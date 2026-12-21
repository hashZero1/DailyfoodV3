import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CanonicalNutrients } from "@/types/nutrition";
import { RecipeLineInput } from "@/types/recipe-nutritions";
import { computeRecipeNutrition } from "./recipe-nutrition";

// Real IFCT per-100g values from the seed file; expected numbers are worked out by hand below.
const seed = JSON.parse(readFileSync("ifct-ingredients-seed.json", "utf8")) as {
  source_id: string;
  canonical_name: string;
  per_100g: CanonicalNutrients;
}[];
const ing = (code: string) => {
  const r = seed.find((x) => x.source_id === code)!;
  return {
    source: "ifct",
    source_id: code,
    canonical_name: r.canonical_name,
    tier: 1 as const,
    per_100g: r.per_100g,
  };
};
const line = (text: string, code: string, grams: number): RecipeLineInput => ({
  line: text,
  grams,
  status: "resolved",
  ingredient: ing(code),
});

const dal = ing("B021").per_100g,
  tomato = ing("D075").per_100g,
  ghee = ing("T013").per_100g;

test("sums by hand: 100 g dal + 150 g tomato + 10 g ghee", () => {
  const r = computeRecipeNutrition([
    line("dal", "B021", 100),
    line("tomato", "D075", 150),
    line("ghee", "T013", 10),
  ]);
  const protein =
    dal.protein_g! + tomato.protein_g! * 1.5 + ghee.protein_g! * 0.1;
  assert.ok(Math.abs(r.total.protein_g.value! - protein) < 1e-4);
  assert.ok(
    Math.abs(r.total.fat_g.value! - (dal.fat_g! + tomato.fat_g! * 1.5 + 10)) <
      1e-4,
  );
  assert.equal(r.total.protein_g.coverage, 1);
  assert.equal(r.total.protein_g.tier, 3); // a summed dish is tier 3
});
test("ghee has no stored energy (IFCT ships 0, stored as null): calories are a floor, not complete", () => {
  assert.equal(ghee.calories_kcal, null);
  const r = computeRecipeNutrition([
    line("dal", "B021", 100),
    line("ghee", "T013", 10),
  ]);
  assert.ok(Math.abs(r.total.calories_kcal.value! - dal.calories_kcal!) < 1e-4);
  assert.ok(Math.abs(r.total.calories_kcal.coverage - 100 / 110) < 1e-4);
  assert.equal(r.total.calories_kcal.is_lower_bound, true);
});
test("null is not zero: B12 is never measured by IFCT", () => {
  const r = computeRecipeNutrition([line("dal", "B021", 100)]);
  assert.equal(r.total.vitamin_b12_mcg.value, null);
  assert.equal(r.total.vitamin_b12_mcg.tier, null);
  assert.equal(r.total.vitamin_b12_mcg.coverage, 0);
});
test("unresolved lines with a known weight lower coverage; ambiguous ones are listed, not guessed", () => {
  const r = computeRecipeNutrition([
    line("dal", "B021", 100),
    {
      line: "100 g mutton",
      grams: 100,
      status: "unresolved",
      ingredient: null,
    },
    { line: "1 cup dal", grams: null, status: "ambiguous", ingredient: null },
  ]);
  assert.ok(Math.abs(r.total.protein_g.coverage - 0.5) < 1e-6);
  assert.equal(r.partial, true);
  assert.equal(r.lines.filter((l) => l.counted).length, 1);
});
test("servings divide; retention scales only the nutrient given", () => {
  const r = computeRecipeNutrition([line("dal", "B021", 200)], {
    servings: 4,
    retention: { protein_g: 0.5 },
  });
  assert.ok(
    Math.abs(r.total.protein_g.value! - dal.protein_g! * 2 * 0.5) < 1e-4,
  );
  assert.ok(
    Math.abs(r.per_serving.protein_g.value! - (dal.protein_g! * 2 * 0.5) / 4) <
      1e-4,
  );
  assert.ok(Math.abs(r.total.fat_g.value! - dal.fat_g! * 2) < 1e-4);
  assert.match(r.assumptions[0], /protein_g/);
});
test("bad inputs are rejected", () => {
  assert.throws(() => computeRecipeNutrition([], { servings: 0 }));
  assert.throws(() =>
    computeRecipeNutrition([], { retention: { protein_g: 1.5 } }),
  );
});
