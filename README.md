# LoPro · Lower Property Tax

[Open the live property tax checkup](https://wenyichen.work/LoPro/)

LoPro helps Travis County homeowners check whether an exemption or an evidence-supported change to their appraisal could lower an upcoming annual property tax bill.

Paste a Travis County address with its ZIP. A single address match starts a lookup in the dated county roll and opens a property comparison. Multiple matches let you choose the property ID on your notice. The optional what-if calculator models an editable 5% reduction in market value. For a more precise projection, enter your dated tax statement and the proposed taxable values for each district. You can edit and print the review for your records.

## Run the website

The website uses HTML, CSS and browser JavaScript modules. It runs as static files without a build step. With Node.js and Python 3 installed, start the local server:

```sh
npm run dev
```

Open <http://localhost:3000>. Search details and private evidence notes stay in the current session. A live address search sends parcel search terms to the public Travis County GIS service. Only the fictional sample belongs in screenshots, public demos and test fixtures.

## Evidence gathered from an address

LoPro matches your address to a parcel and checks its ID against the Travis Central Appraisal District’s December 2026 supplemental roll. For covered single-family homes it displays the recorded living area, year built, market value and appraised value, plus up to three physically similar homes. It compares the recorded appraised values and explains where yours sits. When matched properties have equal recorded lot sizes, it also compares their land values. A difference warrants checking the lots, improvements and condition before using it to request a lower value.

The public Supabase Storage bucket `county-evidence` serves the dated reference records under `2026/`. Each request retrieves a group of county records by numeric file name. The browser joins the subject and its comparable IDs. The public reference files contain selected county property facts. Homeowner notes, uploaded documents and user cases are outside this dataset.

The 2026 figures establish a historical comparison for an upcoming notice. The website distinguishes an excluded or missing property, a temporarily unavailable dataset, and a qualifying property with no usable comparisons. The optional savings calculator shows how a possible change would affect the bill. A dollar claim for 2027 still needs the proposed value and supporting evidence for that tax year.

To reproduce this release, download the **2026 Supplemental Appraisal Roll Export** (supplement 337) from TCAD. Run the importer against the original ZIP and a fresh output directory. Upload the 256 resulting JSON files into the public reference bucket’s `2026` folder. Keep the original ZIP out of the site, bucket and repository. Only the project's administrators need upload permission.

```sh
python3 scripts/import_appraisal_roll.py /path/to/official-supplement-337.zip /tmp/lopro-reference-2026
```

[TCAD official appraisal exports](https://traviscad.org/publicinformation)

## How to read the savings estimate

- The address preview uses the county’s market and assessed values. It calculates how far the proposed market value falls below the assessed value and applies the displayed rate to that difference. If the proposed market value stays at or above the current assessed value, the preview shows $0. The percentage is a what-if assumption. A claim for a lower value needs supporting evidence.
- The preview labels which 2026 taxing units it could match. If it cannot identify any, it displays the Travis County portion only. You can enter the combined rate from your statement. Exemptions and tax ceilings can reduce the modeled savings.
- Estimates use the two projected taxable amounts for each taxing unit and the adopted rate per $100. The calculator shows the rate year, baseline, scenario and difference. A previous year’s rates can be used to model the next year.
- The Austin preset includes Travis County, City of Austin, Central Health, Austin ISD and Austin Community College. Check each entity against the tax statement, add any missing district and edit amounts as needed. The standard general-homestead model omits special exemptions and individual tax ceilings. An unhandled ceiling leaves the estimate pending.
- A lower market value can leave the bill unchanged if the cap keeps the taxable value the same. The county parcel layer has no explicit tax year or living area. Its current figures and nearby properties are leads for verification against dated records.
- Review your actual bill and compare the original and final taxable amounts for the same year to establish realized savings.

[2026 rate and exemption source, page 2](https://www.traviscountytx.gov/images/planning_budget/Docs/2027/FY_27_Budget_in_Brief--_English_FINAL.pdf#page=2) · [Travis CAD](https://traviscad.org/propertysearch) · [Tax statements](https://tax-office.traviscountytx.gov/properties/taxes/account-search)

## Supabase setup

The live site reads two public catalogs from the LoPro Supabase project. One provides official county resources. The other supplies five 2026 taxing-unit rates and standard homestead exemptions for the savings calculator. Bundled copies keep the review usable if Supabase is unavailable. Address searches go directly to the county, and evidence notes remain in the current browser session.

1. Run `npm run setup:supabase` from this repository on a machine with npm registry access. It installs the exact CLI dev dependency, initializes Supabase when necessary, and starts the Supabase plugin installer. Select Codex if the installer prompts for an agent. Commit the generated lockfile and Supabase configuration.
2. For a new hosted project, run [sources.sql](supabase/schemas/sources.sql) and [austin_rates.sql](supabase/schemas/austin_rates.sql) in its SQL Editor. Both are already applied to the live LoPro project. Visitors have read-only access to the catalog fields through row-level security.
3. Open **Connect** in that project. Set its public project URL and its `sb_publishable_` key in [supabase-public-config.js](supabase-public-config.js). This static file is public. Keep all secret keys, database passwords, and homeowner documents outside the repository.
4. If using the CLI with the hosted project, run `npx supabase login`, then `npx supabase link --project-ref YOUR_PROJECT_REF`. For read-only Codex access to LoPro, open this repository as a trusted project and run `./scripts/connect-lopro-mcp.command` on your Mac. Select the LoPro organization in the browser and approve the requested access. In a fresh project chat, ask Codex to count the rows in `public.tax_rates` using the `lopro` MCP connection. The expected result is five.

## Publication

For GitHub Pages, publish the root of the `main` branch. All frontend resources use relative paths so the site works under the repository’s project URL.
