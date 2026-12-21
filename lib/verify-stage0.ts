/**
 * Stage 0 live verification. Read-only: it never writes to your tables.
 *
 *   npx tsx --conditions=react-server scripts/verify-stage0.ts [barcode ...]
 *
 * Needs .env.local-style env (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY; USDA_FDC_API_KEY
 * is only needed by the USDA seed). Pass 1-5 real Indian barcodes to also check Open Food Facts.
 *
 * Output: PASS / FAIL / CHECK lines. FAIL = something is wrong. CHECK = a number for YOU to compare
 * with a source (a package label, the USDA website). Not run by me: my sandbox cannot reach Supabase.
 *
 * Idempotency: run this after the first seed run, then run the seeds again, then run this again.
 * It saves row counts to .stage0-counts.json and fails if they changed (duplicates or deletions).
 */
import "dotenv/config";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { getProductByBarcode } from "../lib/openfoodfacts";
import { toGrams } from "@/app/actions/unit-conversion";
import { resolveRecipeNutrition } from "@/app/actions/recipe-nutrition";
import { resolveIngredient } from "./ingredients";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);
let fails = 0;
const pass = (m: string) => console.log(`PASS  ${m}`);
const fail = (m: string) => {
  fails++;
  console.log(`FAIL  ${m}`);
};
const check = (m: string) => console.log(`CHECK ${m}`);

async function count(
  table: string,
  filter?: (q: any) => any,
): Promise<number | null> {
  let q: any = supabase.from(table).select("*", { count: "exact", head: true });
  if (filter) q = filter(q);
  const { count: c, error } = await q;
  if (error) {
    fail(`${table}: ${error.message}`);
    return null;
  }
  return c;
}

async function main() {
  console.log("== 1. Tables and columns ==");
  for (const [t, cols] of [
    [
      "ingredients",
      "id,canonical_name,source,source_id,per_100g,is_cooked,food_group,aliases,scientific_name,common_name,also_known_as,common_name_source,common_name_reviewed",
    ],
    ["branded_products", "barcode"],
    ["unit_definitions", "unit,kind,ml,basis,source"],
    [
      "unit_conversions",
      "ingredient_id,food_group,state,unit,grams_per_unit,basis,source",
    ],
    ["ingredient_name_suggestions", "ingredient_id,suggested_name,status"],
  ] as const) {
    const { error } = await supabase.from(t).select(cols).limit(1);
    error
      ? fail(
          `${t}: ${error.message} (did you run the SQL file that creates it?)`,
        )
      : pass(`${t} has the expected columns`);
  }

  console.log("\n== 2. Row counts and idempotency ==");
  const ifct = await count("ingredients", (q) => q.eq("source", "ifct"));
  const usda = await count("ingredients", (q) => q.eq("source", "usda"));
  const defs = await count("unit_definitions");
  const convs = await count("unit_conversions");
  ifct === 542
    ? pass("542 IFCT rows")
    : fail(`IFCT rows = ${ifct}, expected 542`);
  usda && usda > 0
    ? pass(`${usda} USDA rows (starter list is about 13 queries)`)
    : fail(`USDA rows = ${usda}`);
  defs === 12
    ? pass("12 unit definitions")
    : check(`unit definitions = ${defs} (seed file has 12)`);
  convs === 40
    ? pass("40 unit conversions")
    : check(`unit conversions = ${convs} (seed file has 40)`);

  const state = { ifct, usda, defs, convs };
  if (existsSync(".stage0-counts.json")) {
    const prev = JSON.parse(readFileSync(".stage0-counts.json", "utf8"));
    JSON.stringify(prev) === JSON.stringify(state)
      ? pass("counts unchanged since last run (seeds are idempotent)")
      : fail(
          `counts changed since last run: ${JSON.stringify(prev)} -> ${JSON.stringify(state)}`,
        );
  } else
    console.log(
      "INFO  first run: counts saved; re-run the seeds, then run this again to prove idempotency",
    );
  writeFileSync(".stage0-counts.json", JSON.stringify(state));

  console.log("\n== 3. IFCT enrichment ==");
  const noGroup = await count("ingredients", (q) =>
    q.eq("source", "ifct").is("food_group", null),
  );
  noGroup === 0
    ? pass("every IFCT row has a food_group")
    : fail(
        `${noGroup} IFCT rows have no food_group (re-run the IFCT seed after the phase 3 SQL)`,
      );
  const { data: al } = await supabase
    .from("ingredients")
    .select("aliases")
    .eq("source", "ifct");
  const noAlias = (al ?? []).filter(
    (r) => !r.aliases || r.aliases.length === 0,
  ).length;
  check(
    `${noAlias} of ${al?.length ?? 0} IFCT rows have no aliases (expected about 112: IFCT lists no local names for them)`,
  );
  const named = await count("ingredients", (q) =>
    q.not("common_name", "is", null),
  );
  console.log(
    `INFO  ${named} rows have a common_name (0 until scripts/enrich-common-names.ts has run)`,
  );

  console.log(
    "\n== 4. USDA spot-check (compare with fdc.nal.usda.gov, per 100 g) ==",
  );
  const { data: usdaRows } = await supabase
    .from("ingredients")
    .select("canonical_name, source_id, per_100g")
    .eq("source", "usda")
    .limit(10);
  for (const r of usdaRows ?? []) {
    const n = r.per_100g as Record<string, number | null>;
    const nulls = Object.values(n).filter((v) => v === null).length;
    const line = `${r.canonical_name} (fdcId ${r.source_id}): ${n.calories_kcal?.toFixed?.(0) ?? "null"} kcal, P ${n.protein_g ?? "null"}, C ${n.carbs_g ?? "null"}, F ${n.fat_g ?? "null"}, ${nulls}/27 null`;
    n.calories_kcal === null ? fail(`calories null: ${line}`) : check(line);
  }

  console.log(
    "\n== 5. IFCT spot-check (compare with the IFCT 2017 book, per 100 g) ==",
  );
  const { data: ifctRows } = await supabase
    .from("ingredients")
    .select("canonical_name, source_id, per_100g")
    .eq("source", "ifct")
    .in("source_id", ["A015", "L003", "T013", "C033", "M001"]);
  for (const r of ifctRows ?? []) {
    const n = r.per_100g as Record<string, number | null>;
    check(
      `${r.source_id} ${r.canonical_name}: ${n.calories_kcal?.toFixed?.(0)} kcal, P ${n.protein_g?.toFixed?.(1)}, C ${n.carbs_g?.toFixed?.(1)}, F ${n.fat_g?.toFixed?.(1)}, B12 ${n.vitamin_b12_mcg} (must be null)`,
    );
    if (n.vitamin_b12_mcg !== null)
      fail(`${r.source_id} has a B12 value; IFCT does not measure it`);
  }

  console.log("\n== 6. Resolver against the live table ==");
  const cases: [string, string][] = [
    ["200 g paneer", "L003"],
    ["1 egg", "M001"],
    ["1 cup milk", "L002"],
    ["2 tbsp ghee", "T013"],
    ["1 cup bajra", "A003"],
  ];
  for (const [line, code] of cases) {
    const { outcome } = await resolveIngredient(line);
    outcome.status === "resolved" && outcome.match.candidate.source_id === code
      ? pass(`"${line}" -> ${code}`)
      : fail(
          `"${line}" -> ${JSON.stringify(outcome.status)} (expected ${code})`,
        );
  }
  const salt = (await resolveIngredient("1 tsp salt")).outcome;
  salt.status === "unresolved"
    ? pass(`"1 tsp salt" is unresolved (no salt in IFCT; correct)`)
    : check(`"1 tsp salt" -> ${salt.status}`);

  console.log("\n== 6b. IFCT energy fix (oils and fats) ==");
  const { data: fats } = await supabase
    .from("ingredients")
    .select("source_id, canonical_name, per_100g")
    .eq("source", "ifct")
    .like("source_id", "T0%");
  const zeroKcal = (fats ?? []).filter(
    (r) =>
      (r.per_100g as any).calories_kcal === 0 && (r.per_100g as any).fat_g > 5,
  );
  zeroKcal.length === 0
    ? pass("no oil/fat row has 0 kcal with fat > 5 g (null instead)")
    : fail(
        `${zeroKcal.length} oil/fat rows still store 0 kcal (re-run the IFCT seed with the updated lib/ifct.ts): ${zeroKcal.map((r) => r.source_id).join(", ")}`,
      );

  console.log("\n== 6c. Unit conversions (NIN Annexure I and II seed) ==");
  const { data: defRows } = await supabase
    .from("unit_definitions")
    .select("unit, ml, basis");
  const ml = (u: string) => Number(defRows?.find((d) => d.unit === u)?.ml);
  ml("katori") === 200 &&
  ml("katori_l") === 360 &&
  ml("katori_s") === 155 &&
  ml("katori_xs") === 115 &&
  ml("glass_small") === 100
    ? pass("katori 200 / 360 / 155 / 115 ml and small glass 100 ml")
    : fail(
        "unit_definitions do not match NIN Annexure I (re-run the unit-conversions seed)",
      );
  const idOf = async (code: string) =>
    (
      await supabase
        .from("ingredients")
        .select("id")
        .eq("source", "ifct")
        .eq("source_id", code)
        .maybeSingle()
    ).data?.id as string;
  const conv = async (
    code: string,
    q: number,
    unit: string,
    group: string | null,
    state?: "raw" | "cooked",
  ) =>
    toGrams({
      quantity: q,
      unit,
      ingredientId: await idOf(code),
      foodGroup: group,
      state,
    });
  const egg = await conv("M001", 1, "piece", "Egg and Egg Products", "raw");
  egg.ok && egg.grams === 40
    ? pass("1 egg = 40 g (NIN: 1/2 egg = 20 g)")
    : fail(`1 egg -> ${JSON.stringify(egg)}`);
  const gheeTsp = await conv("T013", 1, "tsp", "Edible Oils and Fats");
  gheeTsp.ok && gheeTsp.grams === 5
    ? pass("1 tsp ghee = 5 g (group row)")
    : fail(`1 tsp ghee -> ${JSON.stringify(gheeTsp)}`);
  const rice = await conv("A015", 1, "katori", "Cereals and Millets", "raw");
  rice.ok && rice.grams === 160
    ? pass("1 katori raw rice = 160 g (Cereals and Millets group row)")
    : fail(`1 katori raw rice -> ${JSON.stringify(rice)}`);
  const gheeTbsp = await conv("T013", 1, "tbsp", "Edible Oils and Fats");
  !gheeTbsp.ok
    ? pass("1 tbsp ghee has no weight yet (known gap, not guessed)")
    : check(`1 tbsp ghee now converts: ${JSON.stringify(gheeTbsp)}`);

  console.log(
    "\n== 6d. Recipe nutrition smoke test (Stage 3 core, own engine) ==",
  );
  const rec = await resolveRecipeNutrition(
    ["100 g toor dal", "2 eggs", "1 tsp ghee", "1 onion"],
    { servings: 2 },
  );
  for (const l of rec.lines)
    console.log(
      `INFO  ${l.counted ? "counted " : "skipped "} ${l.line} -> ${l.matched ?? "-"} ${l.grams ?? "?"} g ${l.note ?? ""}`,
    );
  const t = rec.total;
  check(
    `total: protein ${t.protein_g.value?.toFixed(1)} g (cov ${t.protein_g.coverage}), fat ${t.fat_g.value?.toFixed(1)} g, kcal ${t.calories_kcal.value?.toFixed(0)} (cov ${t.calories_kcal.coverage}, floor=${t.calories_kcal.is_lower_bound}); B12 ${t.vitamin_b12_mcg.value} (expect null for IFCT-only)`,
  );
  rec.lines.filter((l) => l.counted).length === 3
    ? pass("dal, eggs and ghee counted")
    : fail(
        "expected 3 counted lines (dal 100 g, 2 eggs = 80 g, 1 tsp ghee = 5 g)",
      );
  const onion = rec.lines[3];
  !onion.counted
    ? pass('"1 onion" left out: no piece weight yet, reported not guessed')
    : check("1 onion now counted: someone added a piece weight");
  check(
    "hand-check: 100 g red gram dal has about 21.7 g protein; 2 eggs (80 g) and ghee add the rest. Compare the printed total with IFCT",
  );

  const barcodes = process.argv.slice(2);
  console.log(`\n== 7. Open Food Facts (${barcodes.length} barcodes) ==`);
  if (!barcodes.length)
    console.log(
      "INFO  none given. Re-run with real barcodes: ... verify-stage0.ts 8901058000290 ...",
    );
  for (const code of barcodes) {
    const p = await getProductByBarcode(code);
    if (!p) {
      fail(`${code}: not found`);
      continue;
    }
    const n = p.per_100g;
    check(
      `${code} ${p.brand ?? ""} ${p.canonical_name ?? ""}: ${n.calories_kcal} kcal, P ${n.protein_g}, C ${n.carbs_g}, sugar ${n.sugar_g}, F ${n.fat_g}, sodium ${n.sodium_mg} mg, complete=${p.nutrition_data_complete}  <- compare with the package`,
    );
  }

  console.log(
    `\n${fails === 0 ? "No FAILs." : `${fails} FAIL(s).`} Every CHECK line needs a human comparison against its source.`,
  );
  process.exit(fails === 0 ? 0 : 1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
