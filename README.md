# LoPro · Lower Property Tax

[Open the live property tax checkup](https://wenyichen.work/LoPro/)

Enter a Travis County street address and ZIP or the numeric property ID from your notice in **Check my property**. If several parcels match, select the ID on the notice. The review shows potential annual savings, a filing date and the next thing to check. From October through December it defaults to the following year in Austin. Change **Notice year** to review another year.

- **How we estimated this** shows before and after values, source year, rates and assumptions. Try a different dollar reduction without changing the filing worksheet. **Add or edit notice** accepts the actual proposed market value, net appraised value before exemptions, delivery and filing dates, evidence notes and any tax ceiling.
- **Download calendar reminders** creates a one-year calendar file for the property condition date, appraisal notice, preparation, filing check and deadline. Import the file into your calendar. Replace the reminders if your notice changes the dates. Dates without a notice are planning estimates under ordinary Texas protest rules. No email or push service is connected.
- **Save this home** remembers one parcel, its annual drafts and verified county records in IndexedDB. Return to LoPro in the same browser for an automatic recheck, or select **Refresh records**. Use the year selector to switch drafts. Add photos and PDFs up to 20 MB each. Choose **Saved on this browser** to erase the home and all years.
- **Prepare my case** creates a draft packet with comparisons, a Form 50-132 worksheet, evidence request and timeline. Print or copy it for review. Photos and PDFs are separate exhibits. File with TCAD by the date on the notice and keep the confirmation. LoPro does not submit anything to TCAD.

### Privacy and background updates

Saving is optional. Private drafts and files stay on this browser and are never written to the public Supabase dataset. Any page on the same site origin can access IndexedDB. Use only a trusted device and site, keep original documents, and expect data loss if the browser clears storage. The feature does not provide encryption, account sync or backup. Address searches query county GIS by house number and ZIP. Public parcel IDs and cohort codes are used to look up records. LoPro sends the public parcel outline to the City of Austin for a floodplain check. The browser reads the closed-sales CSV in memory. Changing views, refreshing or clearing results discards the search. Calendar files omit identifying details.

The [weekly background refresh](docs/roll-refresh.md) can publish new, validated public TCAD supplements to Supabase Storage without LoPro being open. It requires GitHub Actions and a server-side repository secret. The site uses the original December 2026 release until the first publication. A supplemental roll can lag the spring notice, so enter your actual notice even when weekly refreshes are active. The county map has no tax year. Its values are never silently treated as a new notice.

## Run the website

The website uses HTML, CSS and browser JavaScript modules. It runs as static files without a build step. With Node.js and Python 3 installed, start the local server:

```sh
npm run dev
```

Open <http://localhost:3000>. Only the fictional sample belongs in public screenshots, demos and test fixtures.

For the complete test suite, use Node 20+ and Python 3.9+. Run `npm ci --ignore-scripts` then `npm test`. The storage tests use fake-indexeddb. No database writes or live county calls are needed for these tests.

## Where the evidence comes from

The GIS search identifies a parcel. The initial dated appraisal data comes from Travis Central Appraisal District’s **December 2026 supplemental roll**. The two exports answer different questions and have different eligibility requirements. [TCAD public information and export layouts](https://traviscad.org/publicinformation)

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

### Land adjustments and maps

The interactive map compares complete groups of 1–40 qualifying peers. It uses [Travis County GIS](https://gis.traviscountytx.gov/server1/rest/services/Boundaries_and_Jurisdictions/TCAD/MapServer/0) for current subdivision shapes, deed leads and addresses. The overlay requires unique, complete geometry for at most 500 subdivision parcels. It checks whether two parcels share an identical edge with a non-A1 parcel explicitly labeled “(PARK)” in its legal description. A shared corner does not count. Inconsistent digitization can hide shared edges. Distances use approximate parcel centers. Neither a boundary nor a price difference proves a valuation error, a legal right of access or a view.

[Austin FloodPro](https://maps.austintexas.gov/FloodPro/) checks the parcel polygon against the effective study areas and the FEMA and City of Austin floodplains. LoPro reports no overlap only with confirmed coverage by both models. Check actual conditions, easements and building placement separately.

The [December 2026 TCAD Supplemental Special Export](https://traviscad.org/publicinformation/) is an independent source for named land adjustments. The static index covers 11,009 eligible parcels with a single confirmed percentage adjustment for Greenbelt, Lake View, Terrain, Creek or Detention Pond. The importer validates the hashes of both source files, eligible IDs, rounded areas, methods, land values, segment reference and percentage. Only the parcel ID, land value, multiplier and an approved label are published. A missing entry means unknown. The browser requires the matching roll edition and land value. The weekly job does not refresh this separate index. A new edition requires another checked import.

To reproduce the index, download the December 1, 2026 special ZIP using the link in the import script. Use the matching CSV from the roll instructions above.

```sh
python3 scripts/import_land_adjustments.py /path/to/special.zip /tmp/lopro-2026/parcel_evidence.csv /tmp/land-adjustments-2026.json
cmp data/land-adjustments-2026.json /tmp/land-adjustments-2026.json
```

### Countywide greenbelt comparison

For a home with a verified positive Greenbelt factor, LoPro automatically searches the 8,992 eligible December 2026 single-adjustment records in [the countywide comparison index](data/greenbelt-2026.json). The default view compares lots with the same valuation method, area within 15%, and estimated land value before the premium within 20%. Divide the recorded land value by the recorded multiplier to estimate that base. Similar homes also need living area within 15% and construction year within 10 years. If no lower-premium home passes, the page starts with similar lots. These are screening choices. Confirm access, views, site conditions, classification, neighborhood and date before using a property in a protest.

Choose a radius or require a matching building class, then select a premium or a group on the map. Results are ordered by approximate straight-line distance between parcel centers. Counts include equal and higher rates for perspective. The neighborhood figure separately covers all other indexed Greenbelt properties in the subject’s TCAD appraisal neighborhood. Compare the dollar values too. A parcel with a smaller percentage can still have a higher land value.

The county map uses local [2025 Census TIGER/Line](https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html) context. The browser requests street labels and outlines from Travis County GIS by public ID in batches of up to 40. Selecting a group also requests adjacent lot outlines by map extent. If GIS is unreachable after lookup, comparisons can still use the bundled centers and property IDs. The CSV includes all the filtered lower premiums and the subject, with street labels when available. The printable view shows the selection and nearest examples by rate. The copied summary and draft evidence request use the default search. Estimates hold the subject’s base fixed, change only its premium and assume any land reduction carries fully through to market value. This illustration never sets a filing value.

To rebuild the dated bundle, use the December 2026 fixed-width ZIP, the matching CSV and the checked special-export index from the steps above. Current county geometries can change with later GIS revisions. These maps use public records without any MLS subscription. The automatic search runs on lookup and refresh. It does not fetch a new annual special export on its own.

```sh
python3 scripts/build_greenbelt.py "$ROLL" /tmp/lopro-2026/parcel_evidence.csv /tmp/greenbelt-2026.json
```

The separate [map context builder](scripts/build_map_context.py) documents its build-only dependencies and pinned Census archives. The checked-in site needs no map service credentials.

### Verified sales

The public roll supplies deed dates and instrument references. Verified sale prices require a separate source. An instrument number can lead to a recorded deed in the county clerk’s search. A dated closing statement, an authorized sold-comparable report, or a case-specific TCAD evidence packet can establish a usable sale price and date when documented. After filing a protest, an owner can access TCAD’s evidence in the district portal with the credentials on the notice. Confirm the price, date, property and sale terms before comparing it with a January 1 appraisal. [Travis County deed records](https://travis.tx.publicsearch.us/) · [TCAD evidence packet FAQ](https://traviscad.org/faqs) · [Official portal instructions](https://traviscad.org/wp-content/uploads/Review-TCADs-Evidence.pdf)

**Search a closed-sales CSV** accepts up to 5 MB. Download a blank CSV in LoPro. Supply Address, CloseDate, ClosePrice, LivingArea, YearBuilt and a source for each row or the whole file. Include latitude and longitude outside the subdivision. A matching street and ZIP can locate a unique subdivision address locally. The screen checks within one mile, ±15% living area and ±10 years of construction, within six calendar months of January 1. Optionally extend the start date to January 1 of the preceding year. These are search preferences. Verify sale terms, timing, condition and location before relying on any price. The tool cannot verify imported data independently.

An MLS integration requires licensed access and permission for the intended use. See [Unlock MLS data licensing](https://www.unlockmls.com/data-licensing). Keep private sales, case evidence and service credentials out of public files and Supabase reference tables. Imported sales are excluded from saved drafts, printed packets and text exports.

## How to read the savings estimate

The automatic estimate uses only a verified parcel with a dated assessment, known exemption status, an Austin ISD match and supported taxing units. It illustrates the most frequent lower land tier if present. Otherwise it models an example $10,000 reduction, limited to the market value. A value supported by the homeowner and a complete notice take precedence. A user-adjusted scenario changes the illustration only. The app lists all other eligible matching lots for cohorts of 1–40 when a full set can be verified.

For the next year, the scenario holds the prior market value flat and assumes a continuing standard homestead where recorded. With no new improvements, the net baseline is at most 110% of the prior post-cap assessment for a continuing homestead. For the roll year itself the model uses that year's post-cap assessment. Both calculations assume no tax ceiling. If a ceiling applies, mark it in the statement calculator. Estimates stop when the inputs cannot support the model. A lower land tier does not establish the right value for a home or the chance of winning.

- Estimates use the two projected taxable amounts for each taxing unit and the adopted rate per $100. The calculator shows the rate year, baseline, scenario and difference. A previous year’s rates can be used to model the next year.
- The Austin preset includes Travis County, City of Austin, Central Health, Austin ISD and Austin Community College. Check each entity against the tax statement, add any missing district and edit amounts as needed. The standard general-homestead model omits special exemptions and individual tax ceilings. An unhandled ceiling leaves the estimate pending.
- A lower market value can leave the bill unchanged if the cap keeps the taxable value the same. The county parcel layer has no explicit tax year or living area. Its current figures and nearby properties are leads for verification against dated records.
- Review your actual bill and compare the original and final taxable amounts for the same year to establish realized savings.

[2026 rate and exemption source, page 2](https://www.traviscountytx.gov/images/planning_budget/Docs/2027/FY_27_Budget_in_Brief--_English_FINAL.pdf#page=2) · [Travis CAD](https://traviscad.org/propertysearch) · [Tax statements](https://tax-office.traviscountytx.gov/properties/taxes/account-search)

## Supabase setup

The live site reads the verified 261,573-row parcel evidence table, official county resources, and five 2026 taxing-unit rates from the LoPro Supabase project. The physical profiles are stored in its public reference bucket. Bundled copies of the resource and rate catalogs keep the review usable if those hosted reads fail. Address searches go directly to the county. Evidence notes stay in the current session unless you save the property locally.

1. Run `npm run setup:supabase` from this repository on a machine with npm registry access. It installs the exact CLI dev dependency, initializes Supabase when necessary, and starts the Supabase plugin installer. Select Codex if the installer prompts for an agent. Commit the generated lockfile and Supabase configuration.
2. For a new hosted project, run [sources.sql](supabase/schemas/sources.sql) and [austin_rates.sql](supabase/schemas/austin_rates.sql) in its SQL Editor. Both are already applied to the live LoPro project. Visitors have read-only access to the catalog fields through row-level security.
3. Open **Connect** in that project. Set its public project URL and its `sb_publishable_` key in [supabase-public-config.js](supabase-public-config.js). This static file is public. Keep all secret keys, database passwords, and homeowner documents outside the repository.
4. If using the CLI with the hosted project, run `npx supabase login`, then `npx supabase link --project-ref YOUR_PROJECT_REF`. For read-only Codex access to LoPro, open this repository as a trusted project and run `./scripts/connect-lopro-mcp.command` on your Mac. Select the LoPro organization in the browser and approve the requested access. In a fresh project chat, ask Codex to count the rows in `public.tax_rates` using the `lopro` MCP connection. The expected result is five.

## Publication

For GitHub Pages, publish the root of the `main` branch. All frontend resources use relative paths so the site works under the repository’s project URL.
