# LoPro · Lower Property Tax

[Open the live property tax checkup](https://wenyichen.work/LoPro/)

Enter a Travis County home address and ZIP in **Check my property**. A unique address match opens the review. If several parcels match, select the ID on the notice. The report highlights what the county figures support and the next fact to verify. Expand **County records and comparison details** to inspect the underlying values. **Other ways to start** opens manual entry, the notice year and a fictional example.

Choose **Prepare my case** to create a draft packet with the county evidence, a Form 50-132 worksheet, a tailored evidence request, and the documents still needed. Print or copy the packet. Add the notice mailing date, printed deadline and hearing date to update the protest timeline. Dates without a notice are planning estimates under the ordinary annual protest rules. A filing confirmation comes from the appraisal district after submission. Private notes remain in the current browser session.

## Run the website

The website uses HTML, CSS and browser JavaScript modules. It runs as static files without a build step. With Node.js and Python 3 installed, start the local server:

```sh
npm run dev
```

Open <http://localhost:3000>. Search details and private evidence notes stay in the current session. A live address search sends parcel search terms to the public Travis County GIS service. Only the fictional sample belongs in screenshots, public demos and test fixtures.

## Where the evidence comes from

The GIS search identifies a parcel. The dated appraisal data comes from Travis Central Appraisal District’s **December 2026 supplemental roll**. The two exports answer different questions and have different eligibility requirements. [TCAD public information and export layouts](https://traviscad.org/publicinformation)

| Data source | Local release coverage | What it measures |
|---|---:|---|
| Supabase Postgres, `public.parcel_evidence` | 261,573 eligible parcels | Each parcel’s land, whole-property market, appraised and assessed values, general homestead indicator, and the distribution of land values for qualifying peers. |
| Supabase Storage, `county-evidence/2026/` | 250,712 physical profiles | Recorded home address, living area reconstructed from floor components, construction year, class, neighborhood and whole-property market/appraised values. Up to three peers match by class, neighborhood, living area and age. Lot size and land value are present when corroborated. |

For the database distribution, peers must share the **same recorded lot square footage, subdivision, appraisal neighborhood, land valuation method and land class**. The subject is excluded. Of the eligible parcels, 57,573 have at least one such peer. The result counts peers below, equal to and above the subject and reports their median land value. The lower tier is the most frequent *exact dollar value* among lower peers. A frequency tie selects the higher of the tied values. The lower tier identifies a difference to investigate. A protest value requires evidence addressing differences such as access, frontage, slope, condition and improvements. The upcoming notice supplies the proposed value for its own tax year.

The database CSV contains public parcel IDs, tax year, grouping codes, recorded values, the **general** homestead indicator, aggregate statistics and a source identifier. It excludes owner names, street addresses, personal exemption categories and homeowner submissions. The import excludes suppressed or confidential accounts, ambiguous or partial lots, and parcels whose land segment and whole-parcel land value cannot be reconciled. An empty cohort means no other eligible exact match in this release. An unavailable hosted table is a separate state.

### Reproduce and publish the two datasets

Download the December **2026 Supplemental Appraisal Roll Export** and keep its original ZIP outside the repository. Run the commands from the repository root, with Python 3 and fresh output paths. [Official source ZIP](https://traviscad.org/wp-content/largefiles/travis_SUPP%20337_2026_WEBSITE%20EXPORT_Renamed.zip)

```sh
ROLL="/path/to/official-supplement-337.zip"
python3 scripts/import_parcel_evidence.py "$ROLL" /tmp/lopro-2026/parcel_evidence.csv
python3 scripts/import_appraisal_roll.py "$ROLL" /tmp/lopro-2026/profiles
python3 -m unittest discover -s test -p 'test_*.py'
```

1. Run the parcel evidence schema in the hosted SQL Editor, then import `parcel_evidence.csv` into `public.parcel_evidence` using Table Editor. The 2026 release is 27.9 MB. Check for 261,573 distinct 2026 parcel IDs, then test an anonymous read by parcel ID and year. The table is available to the website once this public read succeeds. [Parcel evidence schema](supabase/schemas/parcel_evidence.sql)
2. Upload the 256 profile files, `00.json` through `ff.json`, to the `2026/` folder of the public Storage bucket `county-evidence`. The browser locates records by numeric property ID modulo 256 and joins peers by ID. Verify a public object read and a property match after publication. Restrict writes to project administrators.

### Verified sales

The public roll supplies deed dates and instrument references. Verified sale prices require a separate source. An instrument number can lead to a recorded deed in the county clerk’s search. A dated closing statement, an authorized sold-comparable report, or a case-specific TCAD evidence packet can establish a usable sale price and date when documented. After filing a protest, an owner can access TCAD’s evidence in the district portal with the credentials on the notice. Confirm the price, date, property and sale terms before comparing it with a January 1 appraisal. [Travis County deed records](https://travis.tx.publicsearch.us/) · [TCAD evidence packet FAQ](https://traviscad.org/faqs) · [Official portal instructions](https://traviscad.org/wp-content/uploads/Review-TCADs-Evidence.pdf)

## How to read the savings estimate

- Estimates use the two projected taxable amounts for each taxing unit and the adopted rate per $100. The calculator shows the rate year, baseline, scenario and difference. A previous year’s rates can be used to model the next year.
- The Austin preset includes Travis County, City of Austin, Central Health, Austin ISD and Austin Community College. Check each entity against the tax statement, add any missing district and edit amounts as needed. The standard general-homestead model omits special exemptions and individual tax ceilings. An unhandled ceiling leaves the estimate pending.
- A lower market value can leave the bill unchanged if the cap keeps the taxable value the same. The county parcel layer has no explicit tax year or living area. Its current figures and nearby properties are leads for verification against dated records.
- Review your actual bill and compare the original and final taxable amounts for the same year to establish realized savings.

[2026 rate and exemption source, page 2](https://www.traviscountytx.gov/images/planning_budget/Docs/2027/FY_27_Budget_in_Brief--_English_FINAL.pdf#page=2) · [Travis CAD](https://traviscad.org/propertysearch) · [Tax statements](https://tax-office.traviscountytx.gov/properties/taxes/account-search)

## Supabase setup

The live site reads the verified 261,573-row parcel evidence table, official county resources, and five 2026 taxing-unit rates from the LoPro Supabase project. The physical profiles are stored in its public reference bucket. Bundled copies of the resource and rate catalogs keep the review usable if those hosted reads fail. Address searches go directly to the county, and evidence notes remain in the current browser session.

1. Run `npm run setup:supabase` from this repository on a machine with npm registry access. It installs the exact CLI dev dependency, initializes Supabase when necessary, and starts the Supabase plugin installer. Select Codex if the installer prompts for an agent. Commit the generated lockfile and Supabase configuration.
2. For a new hosted project, run [sources.sql](supabase/schemas/sources.sql) and [austin_rates.sql](supabase/schemas/austin_rates.sql) in its SQL Editor. Both are already applied to the live LoPro project. Visitors have read-only access to the catalog fields through row-level security.
3. Open **Connect** in that project. Set its public project URL and its `sb_publishable_` key in [supabase-public-config.js](supabase-public-config.js). This static file is public. Keep all secret keys, database passwords, and homeowner documents outside the repository.
4. If using the CLI with the hosted project, run `npx supabase login`, then `npx supabase link --project-ref YOUR_PROJECT_REF`. For read-only Codex access to LoPro, open this repository as a trusted project and run `./scripts/connect-lopro-mcp.command` on your Mac. Select the LoPro organization in the browser and approve the requested access. In a fresh project chat, ask Codex to count the rows in `public.tax_rates` using the `lopro` MCP connection. The expected result is five.

## Publication

For GitHub Pages, publish the root of the `main` branch. All frontend resources use relative paths so the site works under the repository’s project URL.
