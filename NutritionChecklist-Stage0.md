# Stage 0 checklist: verify everything on live services

Nothing in the nutrition subsystem has touched real Supabase, USDA or Open Food Facts yet. Do this
before building anything new. Tick each box; fix before moving on.

_Updated 21 Dec 2026 to also check everything built since the first version: Stage 2 resolver and default picks, Stage 2b names, the NIN unit seed, the IFCT energy fix and the Stage 3 recipe engine._

## A. Database (Supabase SQL editor, in this order)

- [ ] `supabase/nutrition-phase1-schema.sql` (if you ran an older version, drop the `ingredients` table first)
- [ ] `supabase/nutrition-phase2-schema.sql`
- [ ] `supabase/nutrition-phase3-schema.sql`
- [ ] `supabase/nutrition-stage2-schema.sql`
- [ ] `supabase/nutrition-stage2b-names-schema.sql`

## B. Seeds (project root; add `USDA_FDC_API_KEY` to `.env.local` first)

- [ ] `npx tsx scripts/seed-ingredients-ifct.ts` (expect 542 inserted, 0 failed). **Run it with the updated `lib/ifct.ts`**: it now stores the 14 oils and fats as unknown energy (null) instead of the package's 0 kcal
- [ ] `npx tsx scripts/seed-ingredients-usda.ts` (about 13 foods; read which food each query matched)
- [ ] `npx tsx --conditions=react-server scripts/seed-unit-conversions.ts` (12 definitions, 40 conversions)
- If a seed fails with a `server-only` error, add `--conditions=react-server`. If the IFCT seed fails on `food_group` / `aliases`, the SQL in section A was skipped.

## C. Verify (read-only)

- [ ] `npx tsx --conditions=react-server scripts/verify-stage0.ts` : no FAIL lines
- [ ] Re-run all three seeds, then run verify again: "counts unchanged" PASS proves idempotency
- [ ] USDA CHECK lines (section 4): open each fdcId on fdc.nal.usda.gov and compare kcal/protein/carbs/fat. Look especially for any Foundation food with null calories
- [ ] IFCT CHECK lines (section 5): compare against the IFCT 2017 book. IFCT energy is stored in kJ and converted (kJ / 4.184)
- [ ] Wrong USDA match? Edit `SEED_QUERIES` in the seed script and re-run (upsert is safe)

### Checks for the later changes (all in the verify script)

- [ ] **Section 6b, IFCT energy fix:** no oil or ghee row shows 0 kcal. IFCT's package ships 0 for all 14 fats; a FAIL means the IFCT seed was not re-run with the new `lib/ifct.ts`
- [ ] **Section 6, resolver and default picks:** "1 egg" -> M001, "1 cup milk" -> L002 (cow milk), "200 g paneer", "2 tbsp ghee", "1 cup bajra", and "1 tsp salt" unresolved
- [ ] **Section 6c, NIN units:** katori 200 ml (not the old 225), big/small/115 ml katori, small glass 100 ml; 1 egg = 40 g; 1 tsp ghee = 5 g; 1 katori raw rice = 160 g; 1 tbsp ghee has no weight yet
- [ ] **Spot-check 5 seeded weights against the NIN pages** (Annexure II, pp.113-122): e.g. spinach 20 g = 3/4 medium katori gives 26.67 g per katori; red gram dal 5 g = 1 tsp. Open `data/unit-conversions.seed.json` and read the `source` and `note` of each row
- [ ] **Section 6d, Stage 3 smoke test:** "100 g toor dal", "2 eggs", "1 tsp ghee" are counted; "1 onion" is skipped (no piece weight). Check the printed protein against 100 g dal (21.7 g) plus eggs. Kcal must show `floor=true` while ghee energy is unknown
- [ ] **Offline tests:** `npx tsx --test lib/*.test.ts` (36 pass) and both resolver evaluations
- [ ] **Common names (E below):** after enrichment, `common_name` appears first in `formatDisplayName`; "Bhindi" style names resolve

## D. Open Food Facts (needs a real package in your hand)

- [ ] Edit `USER_AGENT` in `lib/openfoodfacts.ts` to a real contact address
- [ ] `npx tsx --conditions=react-server scripts/verify-stage0.ts <barcode1> ... <barcode5>`
- [ ] For each barcode compare kcal, protein, carbs, sugar, fat and sodium with the printed label. Salt on a label is not sodium (sodium = salt / 2.5)
- [ ] Try one product with partial nutrition and one not in OFF: expect `nutrition_data_complete=false` and "not found"

## E. Common names (optional, uses Gemini)

- [ ] `GEMINI_API_KEY` set; `npx tsx scripts/enrich-common-names.ts --file-only` and read the first batch in `data/common-names.json`
- [ ] If the names look right, run without `--file-only` (writes to Supabase, marked AI and unreviewed)
- [ ] If the request fails, the Google Search grounding request shape needs adjusting; tell me the error

## F. Resolver evaluation (offline, already passes)

- `npx tsx scripts/eval-ingredient-resolution.ts` (golden) and `... data/ingredient-holdout.json`

## Exit check

Seeds idempotent on re-run, USDA and IFCT values match their sources, and OFF values match a package label in hand.
Send me any FAIL lines or mismatches and I will fix the adapter.
