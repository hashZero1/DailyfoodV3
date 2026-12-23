# AI Recipe & Meal Assistant

An AI-assisted recipe, pantry and meal-planning web app for Indian and global home cooking, with a
verified, source-traceable nutrition layer built alongside it.

**Core rule of the whole project: AI explains and arranges real data; it never invents a nutrient
value.** Every number traces to a source and a confidence tier.

_Last updated 22 Dec 2026. Plan, decisions and exit checks: `nutrition-data-roadmap.md`. Live
verification steps: `nutrition-stage0-checklist.md`. Flaw review of the original RAG plan:
`rag-roadmap-review.md`._

---

## Contents

1. [What the app does](#1-what-the-app-does)
2. [Tech stack](#2-tech-stack)
3. [Getting started](#3-getting-started)
4. [The nutrition subsystem: how it works](#4-the-nutrition-subsystem-how-it-works)
5. [Project status](#5-project-status)
6. [File map](#6-file-map)
7. [Setup for the nutrition subsystem](#7-setup-for-the-nutrition-subsystem)
8. [Testing and verification](#8-testing-and-verification)
9. [Data sources and licensing](#9-data-sources-and-licensing)
10. [Things to know (corrections and caveats)](#10-things-to-know-corrections-and-caveats)
11. [Open decisions](#11-open-decisions)
12. [What comes next](#12-what-comes-next)

---

## 1. What the app does

**Core (Phase 2, complete)**

| Route                    | What it is                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| `/`                      | Home                                                                                              |
| `/search`                | Recipe search with filters, plus natural-language search                                          |
| `/recipes/[id]`          | Recipe detail, with AI explanation (summary, unfamiliar ingredients, step tips, beginner rewrite) |
| `/favorites`             | Saved recipes                                                                                     |
| `/pantry`                | Pantry with CRUD, expiration dates and low-stock flags                                            |
| `/fridge`                | "What's in my Fridge"                                                                             |
| `/meal-plan`             | Meal planner, including AI-generated plans                                                        |
| `/shopping-list`         | Shopping list                                                                                     |
| `/cook-with-what-i-have` | AI "Cook With What I Have" (no login needed)                                                      |

**AI Chef layer (Phase 3)**

- Done: natural-language search, "Cook With What I Have", AI meal plans, AI recipe explanation, and AI
  ingredient substitution (Spoonacular data first, then AI explains the trade-offs; shown with an
  `(AI-suggested)` badge).
- Quick wins: serving-size scaler, "Use it up" pantry-expiry suggestions, AI-estimated INR cost per
  serving, nutrition trends dashboard (recharts), wine and beverage pairing.
- Remaining: **AI recipe modification** (make it vegetarian, dairy-free, higher-protein...). It needs real
  recalculated nutrition, which the nutrition subsystem below is being built to provide. After that,
  the voice cooking assistant (P2, the biggest remaining lift).

**Production readiness (in progress)**

- Done: rate limiting on all 6 Gemini-calling Server Actions (10 requests per minute per user or IP,
  via Upstash).
- Remaining: verify Supabase RLS is locked down, error boundaries, Auth0 production config (separate
  callback URLs, rotated secret), Spoonacular quota-exhaustion handling, deployment (likely Vercel),
  and an SEO and accessibility pass.

---

## 2. Tech stack

| Layer          | Choice                                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework      | Next.js 16 (App Router), TypeScript                                                                                                                 |
| UI             | Tailwind v4, shadcn/ui, recharts                                                                                                                    |
| Auth           | Auth0 v4                                                                                                                                            |
| Database       | Supabase Postgres, no ORM. The service-role key is used server-side only. RLS is enabled with **no policies**, so only the server can read or write |
| Recipe data    | Spoonacular, behind a server-only service layer (`lib/spoonacular.ts`)                                                                              |
| AI             | Gemini (`gemini-3.5-flash-lite`)                                                                                                                    |
| Rate limiting  | Upstash Redis                                                                                                                                       |
| Nutrition data | USDA FoodData Central, IFCT 2017 (via `@ifct2017/compositions`), Open Food Facts                                                                    |
| Test runner    | `node:test` through `tsx`                                                                                                                           |

---

## 3. Getting started

```bash
npm install
npm run dev        # or yarn dev / pnpm dev / bun dev
```

Open http://localhost:3000. Environment variables are listed in
[section 7](#7-setup-for-the-nutrition-subsystem). Deployment target is Vercel; see the
[Next.js deployment docs](https://nextjs.org/docs/app/building-your-application/deploying).

---

## 4. The nutrition subsystem: how it works

### Why it exists

Spoonacular's nutrition figures are US and global-commodity-centric and limited to its own corpus. The
subsystem adds a second, region-aware layer grounded in official food-composition science (USDA and
India's ICMR-NIN IFCT 2017), packaged-food labels (Open Food Facts), and household measures from the
ICMR-NIN _Dietary Guidelines for Indians 2024_. It sits **alongside** Spoonacular: Spoonacular stays the
source of recipe content, and this layer overrides nutrition whenever it has a confident match.

### The pipeline

```
 "2 tbsp chopped coriander leaves"            a free-text recipe line
            │
   ┌────────▼─────────┐
   │ parse line       │  quantity 2, unit tbsp, name "coriander leaves"     lib/ingredient-resolver-core.ts
   └────────┬─────────┘
   ┌────────▼─────────┐
   │ resolve name     │  match against `ingredients` (IFCT + USDA):
   │                  │  common name, official name, local names (aliases)
   │                  │  -> resolved | ambiguous (+ candidates) | unresolved
   └────────┬─────────┘
   ┌────────▼─────────┐
   │ convert to grams │  ingredient row -> IFCT food-group row -> density x volume
   │                  │  state (raw/cooked) required when rules differ       lib/unit-conversions*.ts
   └────────┬─────────┘
   ┌────────▼─────────┐
   │ sum nutrients    │  per nutrient: { value, tier, sources, coverage }
   │                  │  null is never zero; coverage weighted by grams      lib/recipe-nutrition*.ts
   └────────┬─────────┘
            ▼
   RecipeNutritionResult  (+ plain-language assumptions, per-line report)
```

Anything the pipeline cannot do confidently is **reported, not guessed**: ambiguous lines list their
candidates, unresolved lines say why, lines with no convertible weight are skipped and shown, and a sum
that is missing contributors is marked `is_lower_bound`.

### Design rules

- **One nutrient shape.** Every source adapts into `CanonicalNutrients`: 27 nutrients per 100 g
  (calories, protein, carbs, fiber, sugar, fat, saturated and trans fat, cholesterol, sodium,
  potassium, calcium, iron, magnesium, zinc, phosphorus, vitamins A/C/D/E/K/B12, folate, thiamin,
  riboflavin, niacin, B6). The rest of the app only ever sees this shape.
- **Null means "not measured", never zero.**
- **Confidence tiers, tracked per nutrient:**
  1. Lab-verified official data (USDA Foundation/SR Legacy, IFCT)
  2. Manufacturer package labels (Open Food Facts)
  3. Algorithmic recipe breakdown. A summed dish is tier 3 even if every ingredient is tier 1
  4. Estimated fallback (scraped macros, AI estimate)
- **No conversion row without a source.** The seed script and the database both refuse an empty
  `source`; every row also carries a `basis` (`published`, `user-defined`, `derived`, `assumed`).
- **AI may suggest names, never nutrients.** Common Indian names are AI-suggested and reviewable. A later
  Gemini tie-break could only pick among candidate IDs that already exist in the verified data, and the
  server would reject any other ID.

### Ingredient resolution (Stage 2) in detail

- Parses quantities (fractions, mixed numbers, unicode ½, glued units like `200g`, ranges are not
  guessed), units (mass, volume, count, plus `inch`, `pinch`, `clove`...) and cooking state.
- Scores each candidate on exact common name, exact official name, the part of the official name before
  the comma ("Onion, big" matches "onion"), and IFCT local names. Partial overlaps score lower, and
  alias-only partial overlaps are heavily discounted.
- Outcomes: **resolved** (top score high and clearly ahead), **ambiguous** (candidates returned) or
  **unresolved** (reason given; water is reported as `negligible`).
- **Default picks** (owner policy) resolve a bare ambiguous word to one food, only if that food is
  already among the matched candidates: egg -> whole egg (1 egg = 40 g), boiled egg, milk -> cow milk
  ("cow milk preferred for better results"), rice, onion, tomato. Add more in `DEFAULT_PICKS`.
- **Reviewed data lives in the core:** `SYNONYMS` (sooji -> semolina, toor dal -> red gram dal...),
  `ALIAS_DENYLIST` (IFCT lists "Oat" under refined wheat flour, "Masur" under pigeon pea) and
  `NEGLIGIBLE`. An alias that exactly equals another food's own name is ignored on the non-owner.
- **Display names** (Stage 2b): most common Indian name first, then "also known as", then the official
  name, e.g. `Bhindi · also known as Okra, Vendakkai · official: Ladies finger`
  (`formatDisplayName`). Common names are generated by `scripts/enrich-common-names.ts` (Gemini with
  search grounding), saved as AI-suggested and unreviewed, and never overwrite reviewed names. Users
  will be able to suggest names later through `ingredient_name_suggestions`.

### Unit conversions (Phase 3) in detail

- `unit_definitions` say what a unit is. `unit_conversions` say what it weighs for a given food.
- **Katori sizes (NIN Annexure I, published):** `katori` 200 ml (the default, medium), `katori_l` 360 ml,
  `katori_s` 155 ml, `katori_xs` 115 ml. `glass_small` 100 ml. `tbsp` 15 and `tsp` 5 (derived from NIN's
  15 g and 5 g, read as water-equivalent ml). `cup` 240 ml is `assumed`. Count units: `piece`, `roti`,
  `idli`, `dosa`.
- **40 weight rows are seeded** from NIN Annexure II (pp.113-122). Each is **derived**: the charts give a
  raw weight and a household measure ("20 g = 3/4 of a medium katori"), so grams per unit = weight divided
  by the fraction. Rows cite their pages and observation counts, and a value is seeded only if its
  observations agree within 10%. They cover about 19 individual foods (spinach, atta, ragi, bajra, jowar,
  rice flakes, four dals, five nuts, whole egg, tomato, orange) and IFCT food groups (Cereals and Millets,
  Green Leafy Vegetables, Other Vegetables, Fruits, Grain Legumes, Edible Oils and Fats, Marine Fish,
  Animal Meat, Poultry). All are raw, except oils.
- **Deliberately not seeded** (NIN's own charts disagree or are ambiguous): rice per katori (the group
  value is used instead), oil or ghee per tablespoon (charts say 10 g, Annexure I says 15 g), cashew
  grams per piece, pulses per katori, foods with several IFCT variants (cowpea, rajma, sesame, banana,
  watermelon), cooked foods, and milk or curd (given in ml with no density).
- **Not available yet:** cooked rice or dal per katori, roti weight, ghee per tablespoon, onion and other
  piece weights. NIN Annexure II covers raw foods only.
- NIN writes the small katori as "150 ml" in charts and "155 ml" in Annexure I; treated as one utensil.
- NIN weighs one representative item per group (rice for cereals, ragi for other millets, lentil for
  pulses, guava for fruits, ivy gourd for vegetables) and says the same weight may be used for others in
  the group. That is what the group-level rows rely on.
- `toGrams()` returns grams **of the food in the stated state**. If rules differ by state and none is
  given it returns `state_required`; it never guesses. Turning cooked grams into raw grams is a later
  yield-factor job.
- IFCT group names (exact strings used for matching): Cereals and Millets, Grain Legumes, Green Leafy
  Vegetables, Other Vegetables, Fruits, Roots and Tubers, Condiments and Spices, Nuts and Oil Seeds,
  Sugars, Mushrooms, Miscellaneous Foods, Milk and Milk Products, Egg and Egg Products, Poultry, Animal
  Meat, Marine Fish, Marine Shellfish, Marine Mollusks, Fresh Water Fish and Shellfish, Edible Oils and
  Fats.

### Recipe nutrition (Stage 3, own engine) in detail

- `computeRecipeNutrition()` (pure) returns, per nutrient, `{ value, tier, sources, coverage,
is_lower_bound }` for the whole recipe and per serving.
- **Coverage is weighted by grams**, so a missing 200 g of mutton costs more than a missing pinch of
  salt. A nutrient nobody measured stays null.
- **Assumptions are part of the result:** no cooking losses and no frying-oil absorption unless listed.
  Retention factors can be passed in, but **none are shipped**, because there is no cited table yet.
- `resolveRecipeNutrition(lines, { servings })` wires the whole pipeline together. A bare count ("2 eggs")
  is read as pieces.
- **Not built:** the Spoonacular-backed implementation (same result shape, computed and displayed, never
  stored), the retention and oil-uptake table, and the AI recipe modification wiring.

---

## 5. Project status

| Phase / stage | Scope                                                            | Status                                                                                                                           |
| ------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1             | USDA + IFCT 2017 -> `ingredients` table                          | Built. Seeds not yet run against live Supabase                                                                                   |
| 2             | Open Food Facts India -> `branded_products` table                | Built. Not verified against live OFF data                                                                                        |
| 3             | Unit conversions (katori, tbsp, roti -> grams)                   | Engine, schema and 18 tests built. **40 NIN weight rows seeded** (raw foods). Cooked foods, roti and ghee per tablespoon missing |
| Stage 2       | Ingredient resolution, aliases, default picks                    | Built and tested offline (12 tests). Golden set 60/61, held-out 16/25, 0 wrong resolutions                                       |
| Stage 2b      | Common Indian names, display order                               | Schema, scoring and enrichment script built. **Script not run live**                                                             |
| Stage 3       | `resolveRecipeNutrition()`, own-engine core and wrapper          | Built and tested offline (6 tests). Not run live. Retention table and Spoonacular-backed version not built                       |
| Stage 0       | Live verification of everything above                            | **Not started. This is the next gate**                                                                                           |
| 4-8           | Badges, pgvector corpus, Firecrawl fallback, self-growing corpus | Not started                                                                                                                      |

**36 offline tests pass** (`npx tsx --test lib/*.test.ts`). Nothing in the nutrition subsystem has yet
touched live Supabase, USDA or Open Food Facts, because it was built in a sandbox with no access to them.

---

## 6. File map

```
types/
  nutrition.ts              CanonicalNutrients (27 fields), CanonicalIngredient (+ food_group, aliases,
                            scientific_name, common_name, also_known_as)
  branded-product.ts        CanonicalBrandedProduct (brand, barcode, serving size)
  unit-conversion.ts        Unit, rule and result types
  recipe-nutrition.ts       NutrientResult, RecipeLineInput, RecipeNutritionResult
lib/
  usda.ts                   USDA FoodData Central adapter (Foundation + SR Legacy only)
  ifct.ts                   IFCT 2017 adapter via @ifct2017/compositions
  openfoodfacts.ts          Open Food Facts adapter (barcode lookup + India search)
  branded-products.ts       Cache-on-lookup layer over openfoodfacts.ts + Supabase
  unit-conversions-core.ts  Pure convertToGrams(), normalizeUnit()
  unit-conversions.ts       Server wrapper: loads rules from Supabase, toGrams(), toGramsForIngredient()
  ingredient-resolver-core.ts  Pure: parse a line, rank candidates, default picks, display names
  ingredient-resolver.ts    Server wrapper: loads `ingredients` (10-minute cache), resolveIngredient()
  recipe-nutrition-core.ts  Pure: null-aware sums, tiers, coverage, assumptions
  recipe-nutrition.ts       Server wrapper: lines -> resolve -> grams -> totals
  *.test.ts                 36 tests (see section 8)
scripts/
  seed-ingredients-usda.ts      Starter list of about 13 staples (needs USDA key)
  seed-ingredients-ifct.ts      All 542 IFCT foods (no network needed)
  seed-unit-conversions.ts      Definitions + conversions from data/unit-conversions.seed.json
  enrich-common-names.ts        Gemini-grounded common Indian names (writes data/common-names.json)
  eval-ingredient-resolution.ts Measures the resolver on the golden and held-out sets
  verify-stage0.ts              Read-only live verification of everything (section 8)
supabase/
  nutrition-phase1-schema.sql   `ingredients`
  nutrition-phase2-schema.sql   `branded_products`
  nutrition-phase3-schema.sql   `ingredients.food_group`, `unit_definitions`, `unit_conversions`
  nutrition-stage2-schema.sql   `ingredients.aliases`, `scientific_name`
  nutrition-stage2b-names-schema.sql  common_name columns, `ingredient_name_suggestions`
data/
  unit-conversions.seed.json    12 unit definitions + 40 NIN-derived conversions, each with source
  ingredient-golden.json        61 hand-written resolution cases (the resolver was tuned against these)
  ingredient-holdout.json       25 cases written after tuning (run once, do not tune against them)
ifct-ingredients-seed.json      Pre-computed rows for all 542 IFCT foods (optional bulk import)
nutrition-data-roadmap.md       Phase plan, staged path, decisions, exit checks
nutrition-stage0-checklist.md   Step-by-step live verification
rag-roadmap-review.md           Flaw review of the original RAG roadmap and the revised staged path
```

---

## 7. Setup for the nutrition subsystem

### 1. Dependencies

```bash
npm install @supabase/supabase-js @ifct2017/compositions
npm install -D tsx dotenv
```

`server-only` is already in the project (used by `lib/spoonacular.ts`).

### 2. Environment variables (`.env.local`)

| Variable                                      | Used by                               | Notes                                                      |
| --------------------------------------------- | ------------------------------------- | ---------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`                    | seeds, resolver, verify               | Existing                                                   |
| `SUPABASE_SERVICE_ROLE_KEY`                   | seeds, resolver, verify               | Existing. Server-side only                                 |
| `USDA_FDC_API_KEY`                            | `lib/usda.ts`                         | **New.** Free key: https://fdc.nal.usda.gov/api-key-signup |
| `GEMINI_API_KEY`                              | AI features, `enrich-common-names.ts` | Existing. Optional `GEMINI_MODEL` overrides the model      |
| `SPOONACULAR_API_KEY`, Auth0 and Upstash vars | rest of the app                       | Unchanged                                                  |

Open Food Facts needs **no key**. Before shipping, edit the `USER_AGENT` constant in
`lib/openfoodfacts.ts` and put a real contact in it (OFF's API etiquette).

### 3. Database

Run in the Supabase SQL editor, **in this order**:

1. `supabase/nutrition-phase1-schema.sql` (if you ran an older version, drop `ingredients` first: the
   unique key changed to `(source, source_id)`)
2. `supabase/nutrition-phase2-schema.sql`
3. `supabase/nutrition-phase3-schema.sql` (adds `food_group`; run before re-seeding IFCT)
4. `supabase/nutrition-stage2-schema.sql` (adds `aliases`, `scientific_name`; run before re-seeding IFCT)
5. `supabase/nutrition-stage2b-names-schema.sql` (names columns and the suggestions table)

All follow the existing access model: RLS enabled with no policies.

### 4. Seed

```bash
npx tsx scripts/seed-ingredients-ifct.ts     # 542 IFCT foods (run after SQL steps 3-4)
npx tsx scripts/seed-ingredients-usda.ts     # about 13 staples, needs the USDA key
npx tsx --conditions=react-server scripts/seed-unit-conversions.ts   # 12 definitions, 40 conversions
npx tsx scripts/enrich-common-names.ts --file-only   # optional: AI common names, review before saving
```

- All seeds are idempotent (upserts). Re-run the IFCT seed whenever `lib/ifct.ts` or the SQL changes.
- `branded_products` has **no seed by design**: Open Food Facts has 3M+ products, so the table fills
  lazily from real barcode lookups and searches.
- Alternative for IFCT: bulk-import `ifct-ingredients-seed.json` through the Supabase dashboard.
- **Likely snag:** `lib/*.ts` import `"server-only"`, which throws outside a Next.js build. If a script
  fails with a server-only error, add `--conditions=react-server`. Untested.

---

## 8. Testing and verification

**Offline (no network, no database):**

```bash
npx tsx --test lib/*.test.ts                                  # 36 tests
npx tsx scripts/eval-ingredient-resolution.ts                 # golden set: 60/61, 0 wrong
npx tsx scripts/eval-ingredient-resolution.ts data/ingredient-holdout.json   # held-out: 16/25, 0 wrong
```

| Test file                       | Tests | Covers                                                                                      |
| ------------------------------- | ----- | ------------------------------------------------------------------------------------------- |
| `unit-conversions.test.ts`      | 13    | Conversion engine on synthetic fixtures                                                     |
| `unit-conversions.seed.test.ts` | 5     | The real seed file through the real engine (egg 40 g, group rows, precedence)               |
| `ingredient-resolver.test.ts`   | 12    | Parsing, aliases, ambiguity, default picks, display order                                   |
| `recipe-nutrition.test.ts`      | 6     | Sums checked by hand against real IFCT values, null handling, coverage, servings, retention |

The held-out evaluation is the honest number: the resolver was tuned against the golden set. The
held-out misses are all safe ones (flagged ambiguous or unresolved, never wrongly resolved).

**Live (you run it, after the SQL and seeds):**

```bash
npx tsx --conditions=react-server scripts/verify-stage0.ts <barcode> <barcode> ...
```

Read-only. It checks tables and columns, row counts (542 IFCT, 12 unit definitions, 40 conversions),
idempotency (counts must not change after re-seeding), the IFCT energy fix, the NIN unit values, the
resolver and the Stage 3 pipeline against the live tables, prints USDA, IFCT and Open Food Facts values
for you to compare with their sources, and ends with PASS, FAIL or CHECK lines. The full ticklist is in
`nutrition-stage0-checklist.md`.

---

## 9. Data sources and licensing

| Source                                         | Package / API                            | License                                                              | Tier      |
| ---------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------- | --------- |
| IFCT 2017 (ICMR-NIN)                           | `@ifct2017/compositions` (older lineage) | MIT (verified in the installed package)                              | 1         |
| USDA FoodData Central                          | REST API                                 | Public domain (US government)                                        | 1         |
| Open Food Facts                                | REST API                                 | ODbL (attribute OFF in your UI; share-alike applies to the database) | 2         |
| ICMR-NIN _Dietary Guidelines for Indians 2024_ | Annexures I and II, transcribed by hand  | Published guideline; every derived value cites its pages             | reference |
| Spoonacular                                    | REST API                                 | Provider terms: see "Spoonacular terms" below                        | n/a       |

**Do not use `@nodef/ifct2017`.** It switched to AGPL-3.0 in April 2025 and adds no regional data over
the MIT package.

**Spoonacular terms.** Only a recipe ID, title and image URL may be stored. Ingredients, instructions and
nutrition may not be stored. Caching needs prior written permission and is capped at 1 hour, and
everything must be deleted if the API is dropped. This blocks the originally planned recipe corpus and
affects the `meal_plan_entries` nutrition snapshot (see open decisions).

---

## 10. Things to know (corrections and caveats)

**IFCT**

- **No regional breakdown.** IFCT samples six regions but publishes one national mean per food (plus a
  standard error). `regn` is metadata, not a region selector.
- **Almost no cooked dishes.** About 9 of 542 entries are cooked-prep names, mostly boiled eggs.
- **Units:** every raw field is grams except `enerc`, which is kJ (converted at 4.184 kJ per kcal).
- **Energy defect:** the package ships `enerc = 0` for all 14 oils and fats (ghee, mustard oil...).
  `lib/ifct.ts` stores those as null so recipe calories show as a floor instead of silently losing the
  oil. Re-run the IFCT seed to apply it.
- **Vitamin B12 is always null**; IFCT does not measure it.
- **`sugar_g` is "free sugars"**, not identical to USDA's "total sugars".
- **Vitamin D looks implausibly high** for some plants (58-118 ug/100g). It is transcribed correctly: NIN
  published it as the first report of D2 in plant foods. Treat as a low-confidence candidate.
- IFCT has no entry for salt, curd, besan, butter, cheese, honey, tofu, oats, mutton or table sugar, so
  those resolve as unresolved until USDA or Open Food Facts rows can match them.
- The package's description says "528 foods"; the data file has 542.

**USDA**

- Only Foundation and SR Legacy are queried. Branded data belongs in `branded_products`.
- The seed takes the top search hit per query, so spot-check matches. Many Indian staples will not
  resolve well in USDA; that is what IFCT covers.
- `is_cooked` is always `false` for USDA rows, and USDA rows have no `food_group` yet, so they only get
  ingredient-specific unit conversions.
- The mapper handles both FDC response shapes (search is flat, detail is nested) and falls back to
  Atwater energy IDs for Foundation foods. Not verified live.
- `ingredients` is unique on `(source, source_id)`. An earlier draft included `region`, which let re-runs
  insert duplicates (NULLs never conflict).

**Open Food Facts**

- Crowd-sourced: a nutrient's unit can vary per product. The adapter reads each record's `_unit` field.
- **Not verified against live data.** Run a few real Indian barcodes and compare with the package.
- Barcode lookups use `world.openfoodfacts.org`; free-text search uses `in.openfoodfacts.org` (v1
  `cgi/search.pl`, because v2 has no text search). There is no separate India database.
- `nutrition_data_complete` is true only when energy, protein, carbs and fat are all present.
- Salt on a label is not sodium (sodium = salt / 2.5).

**Resolver and units**

- Held-out resolution is 64% strict. The misses are safe (ambiguous or unresolved), for example "1 cup cow
  milk" returns a single-candidate ambiguity, and "sesame oil" and "black pepper powder" are unresolved.
- "1 lemon" returns only the juice entry, flagged ambiguous, because IFCT has no whole lemon.
- A few seeded weights rest on a single NIN observation and say so in their note.
- IFCT group matching works for IFCT rows only.

**Existing `schema.sql` housekeeping (not part of this subsystem)**

- `shopping_list_items` is created three times (harmless, but the later copies drop the `source` column).
- `meal_plan_entries` has both `protein_g`/`carbs_g`/`fat_g` and `protein`/`carbs`/`fat`. Check which
  names your code reads.

---

## 11. Open decisions

**Settled**

1. **Spoonacular vs this system:** override nutrition with this system when a confident match exists,
   fall back to Spoonacular (tier 4) otherwise.
2. **Region handling:** moot, IFCT has no regions. Standard error could later flag "varies regionally".
3. **Katori:** 200 ml, the NIN medium katori (published), replacing the earlier 225 ml midpoint.
4. **Names:** most common Indian name first, then "also known as", then the official English name.
5. **Defaults:** whole egg for "egg", cow milk for "milk" (with a note), plus rice, onion and tomato.

**Open**

1. **Where do corpus recipes come from?** Spoonacular's terms block the planned corpus. Options:
   user-submitted, self-authored, a licensed dataset, or scraped with a legal read.
2. **Is the `meal_plan_entries` nutrition snapshot covered by your Spoonacular terms?** Either draft the
   permission email, or change the snapshot to store IDs only.
3. **Spoonacular-backed `resolveRecipeNutrition()` first** (faster, tier 4) **or wait for the own
   engine** before AI recipe modification?
4. **Oil and ghee energy:** derive it from fat (9 kcal/g), labelled as derived, or leave recipe calories as
   a floor?
5. **Cooked-food, roti and piece weights:** from IFCT or NIN recipe tables, or your own weighed values
   stored as `user-defined`?
6. **Gemini tie-break** for ambiguous lines: Gemini would see only the candidate IDs (real `ingredients`
   rows), must answer with one, and the server rejects any other ID. Build it or not?

---

## 12. What comes next

1. **Stage 0: verify live** (`nutrition-stage0-checklist.md`). Run the SQL and seeds, then
   `verify-stage0.ts`, then compare the printed USDA, IFCT and barcode values with their sources. Until
   this passes, hold off on new building.
2. **Finish Stage 1:** source cooked-food, roti and piece weights.
3. **Finish Stage 3:** retention and oil-uptake table (USDA Release 6 plus an Indian supplement, with an
   explicit oil assumption), the Spoonacular-backed implementation, then wire into AI recipe
   modification: Gemini returns a schema-constrained ingredient list, the engine recomputes, the UI
   shows verified totals.
4. **Stage 4:** confidence badges, shipped the moment any computed number appears.
5. **Stage 5:** pgvector corpus (`gemini-embedding-001`, reduced dimensions), a source-qualified
   `recipe_ref` replacing the integer `recipe_id`, hybrid search with RRF.
6. **Stage 6:** Firecrawl `/scrape` plus schema-constrained Gemini extraction, a moderation queue, and
   a self-growing corpus.
7. **Independent tracks:** production-readiness checklist (section 1) and the voice cooking assistant.
