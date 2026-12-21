This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

<!-- OCT INFORMATION -->

# Regional Nutrition Data Subsystem

Companion to the Recipe & Meal Assistant app. Adds a verified, source-traceable nutrition
layer (USDA, IFCT 2017, Open Food Facts) that sits **alongside** Spoonacular rather than
replacing it. Core rule carried over from the rest of the app: **AI never invents a nutrient
value.** Every number traces to a source and a confidence tier.

Full phase plan: `nutrition-data-roadmap.md`.

---

## Status

| Phase | Scope                                                                            | Status                                         |
| ----- | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| 1     | USDA + IFCT 2017 -> `ingredients` table                                          | Built, seeds not yet run against live Supabase |
| 2     | Open Food Facts India -> `branded_products` table                                | Built, not verified against live OFF data      |
| 3     | `unit_conversions` (katori, tbsp, roti -> grams)                                 | Next                                           |
| 4-8   | Firecrawl, resolution engine, pgvector corpus, confidence-tier UI, live fallback | Longer-horizon                                 |

---

## File map

```
types/
  nutrition.ts            Canonical nutrient schema (27 fields, all per 100g) + CanonicalIngredient
  branded-product.ts      CanonicalBrandedProduct (adds brand, barcode, serving size)
lib/
  usda.ts                 USDA FoodData Central adapter (Foundation + SR Legacy only)
  ifct.ts                 IFCT 2017 adapter via @ifct2017/compositions
  openfoodfacts.ts        Open Food Facts adapter (barcode lookup + India search)
  branded-products.ts     Cache-on-lookup layer over openfoodfacts.ts + Supabase
scripts/
  seed-ingredients-usda.ts
  seed-ingredients-ifct.ts
supabase/
  nutrition-phase1-schema.sql   `ingredients` table
  nutrition-phase2-schema.sql   `branded_products` table
ifct-ingredients-seed.json      Pre-computed rows for all 542 IFCT foods (optional bulk import)
nutrition-data-roadmap.md       Phase plan, open decisions, corrections log
```

---

## Setup

### 1. Dependencies

```bash
npm install @supabase/supabase-js @ifct2017/compositions
npm install -D tsx dotenv
```

`server-only` is already in your project (used by `lib/spoonacular.ts`).

### 2. Environment variables (`.env.local`)

| Variable                                                        | Used by                      | Notes                                                      |
| --------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`                                      | seeds, `branded-products.ts` | Existing                                                   |
| `SUPABASE_SERVICE_ROLE_KEY`                                     | seeds, `branded-products.ts` | Existing. Server-side only                                 |
| `USDA_FDC_API_KEY`                                              | `lib/usda.ts`                | **New.** Free key: https://fdc.nal.usda.gov/api-key-signup |
| `SPOONACULAR_API_KEY`, `GEMINI_API_KEY`, Auth0 and Upstash vars | rest of app                  | Unchanged                                                  |

Open Food Facts needs **no key**. Before shipping, edit the `USER_AGENT` constant in
`lib/openfoodfacts.ts` and put a real contact email in it (OFF's API etiquette).

### 3. Database

Run in the Supabase SQL editor, in order:

1. `supabase/nutrition-phase1-schema.sql`
2. `supabase/nutrition-phase2-schema.sql`

Both follow your existing access model: RLS enabled with **no policies**, so only the
service-role key (server-side) can read or write.

### 4. Seed

```bash
npx tsx scripts/seed-ingredients-ifct.ts   # all 542 IFCT foods, no external network needed
npx tsx scripts/seed-ingredients-usda.ts   # starter list of ~13 staples, needs USDA key
```

`branded_products` has **no seed script by design**. Open Food Facts has 3M+ products, so the
table fills lazily from real barcode lookups and searches.

**Alternative for IFCT:** bulk-import `ifct-ingredients-seed.json` through the Supabase
dashboard instead of running the script.

**Likely snag:** `lib/*.ts` import `"server-only"`, which throws outside a Next.js build. If a
seed script fails with a server-only error, try
`npx tsx --conditions=react-server scripts/<file>.ts`. This is untested; I could not run the
scripts in my sandbox.

---

## Data sources and licensing

| Source                | Package / API                            | License                                                              | Tier |
| --------------------- | ---------------------------------------- | -------------------------------------------------------------------- | ---- |
| IFCT 2017 (NIN/ICMR)  | `@ifct2017/compositions` (older lineage) | MIT (verified in installed package)                                  | 1    |
| USDA FoodData Central | REST API                                 | Public domain (US government)                                        | 1    |
| Open Food Facts       | REST API                                 | ODbL (attribute OFF in your UI; share-alike applies to the database) | 2    |

**Do not use `@nodef/ifct2017`.** It switched to AGPL-3.0 in April 2025, and its AGPL release
adds no regional data over the MIT package.

---

## Confidence tiers

1. Lab-verified official data (USDA Foundation/SR Legacy, IFCT)
2. Manufacturer package labels (Open Food Facts)
3. Algorithmic recipe breakdown (Phase 5)
4. Estimated fallback (scraped macros, AI estimate)

Tracked **per nutrient**, not just per recipe. Phase 7 surfaces these as badges, extending the
existing `(AI-suggested)` pattern.

---

## Things to know (corrections and caveats)

**IFCT**

- **No regional breakdown.** IFCT samples six regions but publishes one national mean per
  food (plus standard error). The `regn` field is metadata, not a region selector.
- **Almost no cooked dishes.** About 9 of 542 entries are cooked-prep names, mostly boiled eggs.
  Phase 5 cannot rely on IFCT for pre-composed dishes.
- **Units:** every raw field is in grams except `enerc`, which is kJ (converted at 4.184 kJ per kcal).
- **Vitamin B12 is always null** for IFCT rows; IFCT does not measure it.
- **`sugar_g` is "free sugars"**, not identical to USDA's "total sugars".
- **Vitamin D looks implausibly high** for some plants (e.g. 58-118 ug/100g). This is
  transcribed correctly: NIN published it as the first report of D2 in plant foods. Treat as a
  low-confidence candidate once Phase 7 exists.
- The package's own description says "528 foods"; the data file actually has 542.

**USDA**

- Only Foundation and SR Legacy are queried. Branded data belongs in `branded_products`.
- Seed takes the top search hit per query, so spot-check matches. Many Indian staples (paneer,
  atta, toor dal) will not resolve well; that is what IFCT covers.
- `is_cooked` is always `false` for USDA rows right now.

**Open Food Facts**

- Crowd-sourced: a nutrient's unit can vary per product. The adapter reads each record's
  `_unit` field and normalizes dynamically.
- **Not yet verified against live data.** Run a few real Indian barcodes and sanity-check output
  before trusting it.
- Barcode lookups use `world.openfoodfacts.org`; free-text search uses `in.openfoodfacts.org`
  (v1 `cgi/search.pl`, because v2 `/search` has no text search). There is no separate India
  database.
- Many products have partial nutrition. `nutrition_data_complete` is true only when energy,
  protein, carbs and fat are all present.

**Existing `schema.sql` housekeeping (not part of this subsystem)**

- `shopping_list_items` is created three times (harmless, but the later copies drop the
  `source` column definition).
- `meal_plan_entries` gets both `protein_g`/`carbs_g`/`fat_g` and `protein`/`carbs`/`fat`.
  Check which names your code actually reads.

---

## Open decisions (from the roadmap)

1. **Spoonacular nutrition:** leaning towards overriding with this system when a confident
   match exists, falling back to Spoonacular (tier 4) otherwise.
2. **Region handling:** moot, since IFCT has no regions. Standard error could later flag
   high-variance nutrients.
3. **Scope:** Phases 1-3 near-term; 4-8 longer-horizon.

---

## Next: Phase 3 (unit conversions)

`unit_conversions` table, category-aware (a katori of rice is not a katori of dal): katori,
tbsp, tsp, cup, piece, roti -> grams. Needed by pantry quantities, recipe scaling and the
Phase 5 resolution engine.

# Regional Nutrition Data Subsystem

Companion to the Recipe & Meal Assistant app. Adds a verified, source-traceable nutrition
layer (USDA, IFCT 2017, Open Food Facts) that sits **alongside** Spoonacular rather than
replacing it. Core rule carried over from the rest of the app: **AI never invents a nutrient
value.** Every number traces to a source and a confidence tier.

Full phase plan: `nutrition-data-roadmap.md`.

---

## Status

| Phase   | Scope                                                                            | Status                                                                                                |
| ------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1       | USDA + IFCT 2017 -> `ingredients` table                                          | Built, seeds not yet run against live Supabase                                                        |
| 2       | Open Food Facts India -> `branded_products` table                                | Built, not verified against live OFF data                                                             |
| 3       | Unit conversions (katori, tbsp, roti -> grams)                                   | Engine + schema built and tested (13/13). **Weight data not yet seeded** (see "Phase 3" below)        |
| Stage 2 | Ingredient resolution (`resolveIngredient(line)`, aliases, golden set)           | Built and tested offline (22 tests). Golden set 57/59, held-out 16/25, 0 wrong resolutions            |
| Stage 3 | `resolveRecipeNutrition()` own-engine core + wrapper                             | Built offline, 36 tests total. Not run live. Spoonacular-backed version and retention table not built |
| 4-8     | Firecrawl, resolution engine, pgvector corpus, confidence-tier UI, live fallback | Longer-horizon                                                                                        |

---

## File map

```
types/
  nutrition.ts            Canonical nutrient schema (27 fields, all per 100g) + CanonicalIngredient
  branded-product.ts      CanonicalBrandedProduct (adds brand, barcode, serving size)
lib/
  usda.ts                 USDA FoodData Central adapter (Foundation + SR Legacy only)
  ifct.ts                 IFCT 2017 adapter via @ifct2017/compositions
  openfoodfacts.ts        Open Food Facts adapter (barcode lookup + India search)
  branded-products.ts     Cache-on-lookup layer over openfoodfacts.ts + Supabase
  unit-conversions-core.ts  Pure convertToGrams() logic (no DB; unit tested)
  unit-conversions.ts     Server wrapper: loads rules from Supabase, toGrams(), toGramsForIngredient()
  unit-conversions.test.ts  13 tests, synthetic fixtures: npx tsx --test lib/unit-conversions.test.ts
types/unit-conversion.ts  Unit/rule/result types
data/
  unit-conversions.seed.json  Unit definitions (katori = 200 ml NIN medium, etc.) + conversions (empty until sourced)
scripts/
  seed-ingredients-usda.ts
  seed-ingredients-ifct.ts
  seed-unit-conversions.ts
supabase/
  nutrition-phase1-schema.sql   `ingredients` table
  nutrition-phase2-schema.sql   `branded_products` table
  nutrition-phase3-schema.sql   `ingredients.food_group`, `unit_definitions`, `unit_conversions`
  nutrition-stage2-schema.sql   `ingredients.aliases`, `scientific_name`
ifct-ingredients-seed.json      Pre-computed rows for all 542 IFCT foods (optional bulk import)
nutrition-data-roadmap.md       Phase plan, open decisions, corrections log
```

---

## Setup

### 1. Dependencies

```bash
npm install @supabase/supabase-js @ifct2017/compositions
npm install -D tsx dotenv
```

`server-only` is already in your project (used by `lib/spoonacular.ts`).

### 2. Environment variables (`.env.local`)

| Variable                                                        | Used by                      | Notes                                                      |
| --------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`                                      | seeds, `branded-products.ts` | Existing                                                   |
| `SUPABASE_SERVICE_ROLE_KEY`                                     | seeds, `branded-products.ts` | Existing. Server-side only                                 |
| `USDA_FDC_API_KEY`                                              | `lib/usda.ts`                | **New.** Free key: https://fdc.nal.usda.gov/api-key-signup |
| `SPOONACULAR_API_KEY`, `GEMINI_API_KEY`, Auth0 and Upstash vars | rest of app                  | Unchanged                                                  |

Open Food Facts needs **no key**. Before shipping, edit the `USER_AGENT` constant in
`lib/openfoodfacts.ts` and put a real contact email in it (OFF's API etiquette).

### 3. Database

Run in the Supabase SQL editor, in order:

1. `supabase/nutrition-phase1-schema.sql`
2. `supabase/nutrition-phase2-schema.sql`
3. `supabase/nutrition-phase3-schema.sql` (adds `ingredients.food_group`; run before re-seeding IFCT)
4. `supabase/nutrition-stage2-schema.sql` (adds `aliases`, `scientific_name`; run before re-seeding IFCT)

Both follow your existing access model: RLS enabled with **no policies**, so only the
service-role key (server-side) can read or write.

### 4. Seed

```bash
npx tsx scripts/seed-ingredients-ifct.ts   # all 542 IFCT foods, no external network needed
npx tsx scripts/seed-ingredients-usda.ts   # starter list of ~13 staples, needs USDA key
```

Re-run the IFCT seed after the Phase 3 SQL so every row gets its `food_group`, then:

```bash
npx tsx --conditions=react-server scripts/seed-unit-conversions.ts   # definitions only, for now
```

`branded_products` has **no seed script by design**. Open Food Facts has 3M+ products, so the
table fills lazily from real barcode lookups and searches.

**Alternative for IFCT:** bulk-import `ifct-ingredients-seed.json` through the Supabase
dashboard instead of running the script.

**Likely snag:** `lib/*.ts` import `"server-only"`, which throws outside a Next.js build. If a
seed script fails with a server-only error, try
`npx tsx --conditions=react-server scripts/<file>.ts`. This is untested; I could not run the
scripts in my sandbox.

---

## Data sources and licensing

| Source                | Package / API                            | License                                                              | Tier |
| --------------------- | ---------------------------------------- | -------------------------------------------------------------------- | ---- |
| IFCT 2017 (NIN/ICMR)  | `@ifct2017/compositions` (older lineage) | MIT (verified in installed package)                                  | 1    |
| USDA FoodData Central | REST API                                 | Public domain (US government)                                        | 1    |
| Open Food Facts       | REST API                                 | ODbL (attribute OFF in your UI; share-alike applies to the database) | 2    |

**Do not use `@nodef/ifct2017`.** It switched to AGPL-3.0 in April 2025, and its AGPL release
adds no regional data over the MIT package.

---

## Confidence tiers

1. Lab-verified official data (USDA Foundation/SR Legacy, IFCT)
2. Manufacturer package labels (Open Food Facts)
3. Algorithmic recipe breakdown (Phase 5)
4. Estimated fallback (scraped macros, AI estimate)

Tracked **per nutrient**, not just per recipe. Phase 7 surfaces these as badges, extending the
existing `(AI-suggested)` pattern.

---

## Things to know (corrections and caveats)

**IFCT**

- **No regional breakdown.** IFCT samples six regions but publishes one national mean per
  food (plus standard error). The `regn` field is metadata, not a region selector.
- **Almost no cooked dishes.** About 9 of 542 entries are cooked-prep names, mostly boiled eggs.
  Phase 5 cannot rely on IFCT for pre-composed dishes.
- **Units:** every raw field is in grams except `enerc`, which is kJ (converted at 4.184 kJ per kcal).
- **Vitamin B12 is always null** for IFCT rows; IFCT does not measure it.
- **`sugar_g` is "free sugars"**, not identical to USDA's "total sugars".
- **Vitamin D looks implausibly high** for some plants (e.g. 58-118 ug/100g). This is
  transcribed correctly: NIN published it as the first report of D2 in plant foods. Treat as a
  low-confidence candidate once Phase 7 exists.
- The package's own description says "528 foods"; the data file actually has 542.

**USDA**

- Only Foundation and SR Legacy are queried. Branded data belongs in `branded_products`.
- Seed takes the top search hit per query, so spot-check matches. Many Indian staples (paneer,
  atta, toor dal) will not resolve well; that is what IFCT covers.
- `is_cooked` is always `false` for USDA rows right now.
- The mapper handles both FDC response shapes (search is flat, detail is nested) and falls
  back to Atwater energy IDs for Foundation foods. Not verified live; spot-check after seeding.
- `ingredients` is unique on `(source, source_id)`. An earlier draft included `region`, which
  let re-runs insert duplicates (NULLs never conflict). If you ran the old SQL, recreate the
  table before seeding.

**Open Food Facts**

- Crowd-sourced: a nutrient's unit can vary per product. The adapter reads each record's
  `_unit` field and normalizes dynamically.
- **Not yet verified against live data.** Run a few real Indian barcodes and sanity-check output
  before trusting it.
- Barcode lookups use `world.openfoodfacts.org`; free-text search uses `in.openfoodfacts.org`
  (v1 `cgi/search.pl`, because v2 `/search` has no text search). There is no separate India
  database.
- Many products have partial nutrition. `nutrition_data_complete` is true only when energy,
  protein, carbs and fat are all present.

**Phase 3 (unit conversions)**

- **Katori = 200 ml**, the NIN _Dietary Guidelines for Indians 2024_ medium katori (Annexure I, p.111),
  basis `published`. This replaces the earlier 225 ml midpoint; it is one value in
  `data/unit-conversions.seed.json`. Other NIN sizes are separate units: `katori_l` 360 ml,
  `katori_s` 155 ml, `katori_xs` 115 ml.
- `tbsp` 15 ml and `tsp` 5 ml follow NIN Annexure I (15 g / 5 g, read as water-equivalent ml), basis
  `derived`. `cup` 240 ml is still `assumed`: NIN lists container volumes (C1-C12), not a 240 ml cup.
- **40 weight rows are seeded** (`data/unit-conversions.seed.json`), all from ICMR-NIN _Dietary Guidelines
  for Indians 2024_, Annexure II (pp.113-122). Each is **derived**: Annexure II gives a raw weight and a
  household measure ("20 g = 3/4 of a medium katori"), so grams per unit = weight / fraction. Every row
  cites its pages and observation count; a value is seeded only if its observations agree within 10%.
  They cover about 19 individual foods (spinach, atta, ragi, bajra, jowar, rice flakes, four dals, five
  nuts, whole egg = 40 g, tomato, orange) and IFCT groups (Cereals and Millets, Green Leafy Vegetables,
  Other Vegetables, Fruits, Grain Legumes, Edible Oils and Fats, Marine Fish, Animal Meat, Poultry).
  All are state `raw`, except oils (`any`).
- **Deliberately not seeded** (NIN's own charts disagree or are ambiguous): rice per katori (child charts
  imply 1.03 g/ml, adult charts 0.8 g/ml, so the group value is used); oil/ghee per tablespoon (charts say
  10 g, Annexure I says a tablespoon is 15 g); cashew grams per piece (1.25 vs 1.67); pulses per katori
  (100 vs 120 g); cowpea, rajma, sesame, banana and watermelon (several IFCT variants); cooked foods
  ("soaked and boiled bajra", "boiled rajma"); milk and curd (given in ml, no density).
- NIN writes the small katori as "150 ml" in the charts and "155 ml" in Annexure I; treated as the same
  utensil (`katori_s`, 155 ml).
- **Not in Annexure II, so not available yet:** cooked rice/dal per katori, roti weight, and ghee per
  tablespoon. The Stage 1 check "1 katori cooked rice / 2 roti / 1 tbsp ghee" is therefore not met.
- `toGrams()` returns grams **of the food in the stated state** (cooked or raw). If rules differ
  by state and the caller gives none it returns `state_required`; it never guesses. Turning
  cooked grams into raw grams is Phase 5 (yield factors).
- Lookup order: ingredient row, then IFCT food-group row, then density x unit volume.
  Matching on food group works for IFCT rows only; USDA rows have no group yet.
- Result carries `basis` (published / user-defined / derived / assumed) for the later
  confidence UI.
- IFCT group names (exact strings used for matching): Cereals and Millets, Grain Legumes,
  Green Leafy Vegetables, Other Vegetables, Fruits, Roots and Tubers, Condiments and Spices,
  Nuts and Oil Seeds, Sugars, Mushrooms, Miscellaneous Foods, Milk and Milk Products,
  Egg and Egg Products, Poultry, Animal Meat, Marine Fish, Marine Shellfish, Marine Mollusks,
  Fresh Water Fish and Shellfish, Edible Oils and Fats.

**Stage 2 (ingredient resolution)**

- `lib/ingredient-resolver-core.ts` (pure) parses "2 tbsp chopped coriander leaves" into quantity,
  unit, name, then ranks `ingredients` by exact name, name before the comma, or IFCT local name.
  Outcomes: `resolved`, `ambiguous` (with candidates), `unresolved`. Never a nearest-food guess.
- `lib/ingredient-resolver.ts` loads the table (10-minute cache) and exposes `resolveIngredient(line)`.
  Matching is in memory, fine up to a few thousand rows; move to SQL after that.
- Reviewed, hand-maintained data lives in the core: `SYNONYMS`, `ALIAS_DENYLIST` (IFCT lists "Oat"
  under refined wheat flour), and `NEGLIGIBLE` (water).
- Measure it: `npx tsx scripts/eval-ingredient-resolution.ts` (golden, 59 lines, tuned against) and
  `... data/ingredient-holdout.json` (25 lines written after tuning; do not tune on it).
- Quantities are parsed but not converted here; pass them to `toGrams()` (Phase 3).
- **Defaults:** `DEFAULT_PICKS` in the core lets a bare ambiguous word resolve to an owner-chosen food
  (egg -> whole egg, milk -> cow milk, rice, onion, tomato). Only used if the pick is among the matched
  candidates. Result carries `default_note` for the UI. Add lines freely; review the choices.
- **Names (Stage 2b):** `common_name` (most common Indian name) is matched like the official name and
  shown first; then `also_known_as`; then the official source name (`formatDisplayName`). Run
  `supabase/nutrition-stage2b-names-schema.sql`, then `npx tsx scripts/enrich-common-names.ts`
  (Gemini with search grounding; unverified, try one batch; writes `data/common-names.json` for review).
  AI names are saved unreviewed and never overwrite reviewed ones. `ingredient_name_suggestions` is the
  table for the later user-suggestion UI.
- Gemini is not wired in. Ambiguous results carry candidate IDs for a later pick-among-these step.

**Stage 3 (recipe nutrition, own engine; built offline, no live run)**

- `lib/recipe-nutrition-core.ts` (pure, 7 tests) sums resolved ingredients per nutrient into
  `{ value, tier, sources, coverage, is_lower_bound }`. Null is never zero; coverage is by grams, so a
  missing 200 g of mutton costs more than a missing pinch; a summed dish is tier 3; servings divide.
  Retention factors are accepted as an option but **none are shipped** (no cited source yet), and the
  result's `assumptions` always says so, including that frying oil is only counted if listed.
- `lib/recipe-nutrition.ts` wires lines -> `resolveIngredient` -> `toGrams` -> totals. Ambiguous lines,
  unresolved lines and lines with no convertible weight are listed and left out, never guessed.
  A bare count ("2 eggs") is read as pieces.
- **IFCT energy defect:** the package ships `enerc = 0` for all 14 oils and fats (ghee, mustard oil...).
  `lib/ifct.ts` now stores those as null, so recipe calories show as a floor instead of silently losing
  the oil. Re-run the IFCT seed. Open decision: derive their energy from fat (9 kcal/g), labelled as derived?
- Not built: the Spoonacular-backed implementation (same `RecipeNutritionResult`), the retention and
  oil-uptake table, and the AI recipe modification wiring.

**Existing `schema.sql` housekeeping (not part of this subsystem)**

- `shopping_list_items` is created three times (harmless, but the later copies drop the
  `source` column definition).
- `meal_plan_entries` gets both `protein_g`/`carbs_g`/`fat_g` and `protein`/`carbs`/`fat`.
  Check which names your code actually reads.

---

## Open decisions (from the roadmap)

1. **Spoonacular nutrition:** leaning towards overriding with this system when a confident
   match exists, falling back to Spoonacular (tier 4) otherwise.
2. **Region handling:** moot, since IFCT has no regions. Standard error could later flag
   high-variance nutrients.
3. **Scope:** Phases 1-3 near-term; 4-8 longer-horizon.

---

## Next

1. Source cooked-food and roti weights (not in Annexure II). Run Stage 0 live checks.
2. Stage 3 remainder: retention/oil-uptake table, Spoonacular-backed implementation, AI recipe modification. Waiting on the Spoonacular decision. See `rag-roadmap-review.md`.
