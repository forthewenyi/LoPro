# LoPro

LoPro helps Travis County homeowners check whether an exemption or an evidence-supported change to their appraisal could lower an upcoming annual property tax bill.

Enter a street address and ZIP, confirm the county parcel, and review similar properties. Add figures from a dated appraisal notice or use the fictional sample. The savings estimate compares the baseline bill with a proposed scenario using each taxing unit’s rate and taxable values. You can edit and print the review for your records. Property tax protests are filed through the county.

## Run the website

The website uses HTML, CSS and browser JavaScript modules. It runs as static files without a build step. With Node.js and Python 3 installed, start the local server:

```sh
npm run dev
```

Open <http://localhost:3000>. Search details and private evidence notes stay in the current session. A live address search sends parcel search terms to the public Travis County GIS service. Only the fictional sample belongs in screenshots, public demos and test fixtures.

## How to read the savings estimate

- Estimates use the two projected taxable amounts for each taxing unit and the adopted rate per $100. The calculator shows the rate year, baseline, scenario and difference. A previous year’s rates can be used to model the next year.
- The Austin preset includes Travis County, City of Austin, Central Health, Austin ISD and Austin Community College. Check each entity against the tax statement, add any missing district and edit amounts as needed. The standard general-homestead model omits special exemptions and individual tax ceilings. An unhandled ceiling leaves the estimate pending.
- A lower market value can leave the bill unchanged if the cap keeps the taxable value the same. The county parcel layer has no explicit tax year or living area. Its current figures and nearby properties are leads for verification against dated records.
- Review your actual bill and compare the original and final taxable amounts for the same year to establish realized savings.

[2026 rate and exemption source, page 2](https://www.traviscountytx.gov/images/planning_budget/Docs/2027/FY_27_Budget_in_Brief--_English_FINAL.pdf#page=2) · [Travis CAD](https://traviscad.org/propertysearch) · [Tax statements](https://tax-office.traviscountytx.gov/properties/taxes/account-search)

## Supabase setup

The site can read its county resource catalog from Supabase. The included official links keep the website usable before a hosted project is connected. Supabase receives only catalog requests.

1. Run `npm run setup:supabase` from this repository on a machine with npm registry access. It installs the exact CLI dev dependency, initializes Supabase when necessary, and starts the Supabase plugin installer. Select Codex if the installer prompts for an agent. Commit the generated lockfile and Supabase configuration.
2. In your hosted Supabase project's SQL Editor, run [supabase/schemas/sources.sql](supabase/schemas/sources.sql). It seeds the public links and grants visitors read-only access using row-level security.
3. Open **Connect** in that project. Set its public project URL and its `sb_publishable_` key in [supabase-public-config.js](supabase-public-config.js). This static file is public. Keep all secret keys, database passwords, and homeowner documents outside the repository.
4. If using the CLI with the hosted project, run `npx supabase login`, then `npx supabase link --project-ref YOUR_PROJECT_REF`. To use the dev plugin’s MCP tools, complete Supabase's separate authorization prompt in Codex.

## Publication

For GitHub Pages, publish the root of the `main` branch. All frontend resources use relative paths so the site works under the repository’s project URL.
