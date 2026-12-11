# Weekly TCAD roll refresh

[Refresh Travis County evidence](../.github/workflows/refresh-roll.yml) checks the [official supplemental appraisal roll](https://traviscad.org/publicinformation/) on Tuesdays at 12:23 UTC. It runs on GitHub while LoPro is closed. Every home uses the same public release. The job receives no searches, saved homes, notes, photos, notices or reminders.

TCAD may publish the new tax year's supplemental roll **after** the spring protest window. The website labels the source year and accepts the actual appraisal notice separately. Keep checking for your notice and file with TCAD by the applicable deadline. This job does not obtain notices, change tax rates, send alerts or submit protests.

## Enable on the original repository

1. Check that the existing Supabase Storage bucket `county-evidence` allows public reads of JSON files and restricts writes to administrators. Leave `2026/` and the Postgres tables in place for fallback.
2. Review the workflow and Python scripts before merging to `main`. Keep permissions to edit workflows and push to that branch limited to trusted maintainers. The publisher is pinned to the LoPro project and repository.
3. In GitHub under **Settings → Secrets and variables → Actions**, add the LoPro project's service role key as the repository secret `SUPABASE_SERVICE_ROLE_KEY`. This is a privileged server credential that bypasses row-level security. Keep it out of browser configuration, files, workflow inputs and logs. The workflow skips downloads and uploads while this secret is absent.
4. From **Actions → Refresh Travis County evidence → Run workflow**, select `main`. Check that the run reports `Updated latest.json.` or `Published release is current.` and confirm the source year in the website. Scheduled runs require GitHub Actions enabled on the default branch. GitHub can pause schedules on public repositories after 60 days without repository activity. Check the run history each spring.

Disable the workflow or remove its secret to stop future updates. Removing the secret leaves published data in place.

## Verify without publishing

Use Python 3.9+ with the America/Chicago time zone database. Only the second command downloads the current ZIP (about 511 MB for December 2026). It processes the files in a temporary directory, reports aggregate counts and discards the output. No Supabase access is needed.

```sh
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B scripts/refresh_roll.py
```

## What changes in Storage

- A weekly check looks for the newest year with a unique **Supplemental Appraisal Roll Export** link under the official TCAD file directory. A matching strong HTTP ETag, URL and size can skip the archive download. Otherwise the job checks the ZIP header date, tax year, layout 8.0.0.33, file sizes, privacy flags and coverage. The script stops if either dataset falls below 200,000 records.
- Each release has 256 JSON files in `county-evidence/releases/YYYYMMDD-<hash>/`. Each property ID maps to a profile and comparison IDs where available, a land record where eligible, and the complete list of other matching lots for groups with 1–40 peers. The original archive stays off Storage. Only public appraisal fields and derived comparisons are published.
- The script checks each upload response, reads a sample shard anonymously and checks for another publisher before switching `releases/latest.json`. A failed partial upload leaves the previous pointer intact. Retry the workflow after fixing the cause. If a new layout appears, review the new field positions and confidentiality flags before updating the importer.
- The December 2026 release used about **159 MB**. Each new release adds storage. Nothing is deleted automatically. Monitor usage and review old or incomplete release folders in Storage. Before manually retiring any release, check the pointer and allow active readers and caches to move to the new release. Preserve the active folder, `latest.json` and the original `2026/` fallback. If a record becomes confidential, review prior public snapshots for removal as well.
