import { legacyRoll, normalizeLand, parcelId, readCaseEvidence } from './case-evidence.js?v=2';
import { readDatedEvidence, readProfiles, shardReader, storageBase } from './dated-evidence.js?v=2';

// A release is immutable. Only this pointer is refreshed between lookups.
// Never follow a manifest-provided storage URL or combine different editions.
const officialArchive = /^https:\/\/traviscad\.org\/wp-content\/largefiles\/(?:[a-z0-9_.()-]|%20)+\.zip$/i;

async function latestRoll(base) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(new URL('releases/latest.json', base), {
      signal: controller.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    // Before the first scheduled import, Storage returns 400 NoSuchKey or 404.
    if (response.status === 404) return null;
    const data = await response.json();
    if (response.status === 400 && data?.code === 'NoSuchKey') return null;
    const { version, year, asOf, release, sourceUrl } = data;
    if (!response.ok || version !== 1 || !Number.isInteger(year) || year < legacyRoll.year ||
        typeof asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) ||
        asOf < '2026-12-01' || new Date(asOf).toISOString().slice(0, 10) !== asOf ||
        ![year, year + 1].includes(Number(asOf.slice(0, 4))) ||
        typeof release !== 'string' || !/^\d{8}-[0-9a-f]{12}$/.test(release) ||
        !release.startsWith(asOf.replaceAll('-', '')) ||
        typeof sourceUrl !== 'string' || !officialArchive.test(sourceUrl)) {
      throw new Error('Invalid appraisal release.');
    }
    return { year, asOf, release, sourceUrl, sourceId: 'tcad_' + release,
      sourceLabel: 'TCAD ' + year + ' appraisal roll, as of ' + asOf };
  } finally {
    clearTimeout(timer);
  }
}

function unavailable(reason) {
  return {
    caseEvidence: { status: 'unavailable', rows: [], reason },
    datedEvidence: { status: 'unavailable', subject: null, comparables: [], reason },
  };
}

async function readRelease(id, base, roll) {
  const getEntry = shardReader(new URL('releases/' + roll.release + '/', base));
  const { kind, entry } = await getEntry(id);
  if (kind === 'unavailable') return unavailable('The ' + roll.year + ' roll could not be loaded. Retry the lookup.');
  const datedEvidence = await readProfiles(id, getEntry, roll);
  const row = normalizeLand(entry?.l, id, roll);
  const home = datedEvidence.subject;
  if (row && home && (row.market !== home.market || row.appraised !== home.appraised ||
      row.neighborhoodCode !== home.neighborhood || (home.lotSqFt !== null && row.lotSqFt !== home.lotSqFt) ||
      (home.landValue !== null && row.landValue !== home.landValue))) {
    return unavailable('The land and building records disagree. Verify the parcel with TCAD.');
  }
  const caseEvidence = { ...roll, rows: [], status: 'empty', reason: 'No matching land record in the ' + roll.year + ' roll.' };
  if (row) {
    caseEvidence.status = 'available';
    caseEvidence.reason = '';
    caseEvidence.rows.push(row);
    if (Array.isArray(entry.p) && entry.p.length <= 40) caseEvidence.peers = entry.p;
  } else if (entry?.l !== undefined) {
    caseEvidence.status = 'unavailable';
    caseEvidence.reason = 'The parcel or source fields could not be verified for this year.';
  }
  return { caseEvidence, datedEvidence };
}

export async function readCountyRoll(parcel, reviewYear) {
  const id = parcelId(parcel?.id);
  const year = Number(reviewYear);
  if (!id || !Number.isInteger(year) || year < legacyRoll.year || year > 2100) {
    return unavailable('Choose a valid property ID and a review year from 2026 to 2100.');
  }
  const base = storageBase();
  if (!base) return unavailable('County evidence storage is unavailable.');
  let roll;
  let warning = '';
  try {
    roll = await latestRoll(base);
  } catch {
    warning = 'The latest roll could not be verified. Only the December 2026 snapshot was checked.';
  }
  if (roll?.year > year) {
    warning = 'The current roll is newer than this review. Only the December 2026 snapshot was checked.';
    roll = null;
  }
  if (!warning && year > (roll ?? legacyRoll).year + 1) {
    warning = 'The available roll is over a tax year behind. Verify your current notice before relying on these figures.';
  }
  if (roll) return { ...await readRelease(id, base, roll), warning };
  // Existing installations have a separate Postgres land table and profile shards.
  const [caseEvidence, datedEvidence] = await Promise.all([
    readCaseEvidence(parcel, legacyRoll.year), readDatedEvidence(parcel),
  ]);
  return { caseEvidence, datedEvidence, warning };
}
