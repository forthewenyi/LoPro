import { supabasePublicConfig } from './supabase-public-config.js';
import { legacyRoll, parcelId } from './case-evidence.js?v=2';

function unavailable(reason, provenance = legacyRoll) {
  return { ...provenance, subject: null, comparables: [], status: 'unavailable', reason };
}

function readRow(raw, expectedId, year) {
  if (!Array.isArray(raw) || (raw.length !== 8 && raw.length !== 10)) return null;
  const [id, address, area, yearBuilt, market, appraised, classCode, neighborhood, lotSqFt, landValue] = raw;
  if (parcelId(id) !== expectedId || typeof address !== 'string' || !address.trim() ||
      !Number.isFinite(area) || area <= 0 || !Number.isInteger(yearBuilt) ||
      yearBuilt < 1600 || yearBuilt > year || !Number.isFinite(market) || market <= 0 ||
      !Number.isFinite(appraised) || appraised <= 0 || typeof classCode !== 'string' || !classCode.trim() ||
      typeof neighborhood !== 'string' || !neighborhood.trim()) return null;
  return {
    id: expectedId, address: address.trim(), area, yearBuilt, market, appraised,
    classCode: classCode.trim(), neighborhood: neighborhood.trim(),
    lotSqFt: Number.isFinite(lotSqFt) && lotSqFt > 0 ? lotSqFt : null,
    landValue: Number.isFinite(landValue) && landValue >= 0 ? landValue : null,
  };
}

function score(subject, candidate) {
  if (candidate.classCode !== subject.classCode || candidate.neighborhood !== subject.neighborhood) return Infinity;
  const areaDifference = Math.abs(candidate.area - subject.area);
  const yearDifference = Math.abs(candidate.yearBuilt - subject.yearBuilt);
  if (areaDifference > subject.area * 0.15 || yearDifference > 10) return Infinity;
  return areaDifference / (subject.area * 0.15) + yearDifference / 10;
}

async function fetchShard(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    if (!response.ok) return { kind: 'unavailable' };
    const data = await response.json();
    return data && typeof data === 'object' && !Array.isArray(data)
      ? { kind: 'found', records: data } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

export function storageBase() {
  try {
    const project = new URL(supabasePublicConfig.projectUrl);
    if (project.protocol === 'https:' && project.hostname.endsWith('.supabase.co') &&
        !project.username && !project.password && !project.port) {
      return new URL('/storage/v1/object/public/county-evidence/', project.origin);
    }
  } catch { /* Local-only deployments can omit Supabase configuration. */ }
  return null;
}

export function shardReader(base) {
  // Keep each read in one published dataset. A comparable in the subject's
  // shard, or multiple comparables in the same shard, share a single request.
  const requests = new Map();
  return async function getEntry(requestedId) {
    const shard = (Number(requestedId) % 256).toString(16).padStart(2, '0');
    if (!requests.has(shard)) requests.set(shard, fetchShard(new URL(shard + '.json', base)));
    const response = await requests.get(shard);
    if (response.kind !== 'found') return response;
    return Object.hasOwn(response.records, requestedId)
      ? { kind: 'found', entry: response.records[requestedId] } : { kind: 'missing' };
  };
}

export async function readProfiles(id, getEntry, provenance = legacyRoll) {
  const source = await getEntry(id);
  if (source.kind === 'unavailable') {
    return unavailable('The dated evidence service could not be reached or read. Try again before drawing a conclusion about this parcel.', provenance);
  }
  if (source.kind === 'missing') {
    return unavailable('This parcel has no entry in the published comparison dataset. You can check its original county record.', provenance);
  }
  const entry = source.entry;
  const subject = readRow(entry?.s, id, provenance.year);
  if (!subject) return unavailable('The dated parcel entry lacks the verified building and appraisal fields needed for a comparison.', provenance);

  // The importer lists at most three candidate IDs; malformed lists cannot
  // expand this request into an unbounded county-wide search.
  const validList = Array.isArray(entry.c) && entry.c.length <= 3;
  const rawIds = validList ? entry.c : [];
  const ids = [...new Set(rawIds.map(parcelId).filter(value => value && value !== id))];
  const fetched = await Promise.all(ids.map(getEntry));
  const candidates = fetched.map((result, i) => result.kind === 'found' ? readRow(result.entry?.s, ids[i], provenance.year) : null);
  const scored = candidates.filter(Boolean).map(candidate => ({ candidate, distance: score(subject, candidate) }))
    .filter(item => Number.isFinite(item.distance))
    .sort((a, b) => a.distance - b.distance || Number(a.candidate.id) - Number(b.candidate.id));

  const addressKey = address => address.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const addresses = new Set([addressKey(subject.address)]);
  const comparables = [];
  for (const { candidate } of scored) {
    const key = addressKey(candidate.address);
    if (addresses.has(key)) continue;
    addresses.add(key);
    comparables.push(candidate);
  }
  const result = { ...provenance, subject, comparables, status: 'verified' };
  if (fetched.some(record => record.kind === 'unavailable')) {
    result.reason = 'Some comparison data could not be reached or read. Retry the lookup to check the remaining candidates.';
  } else if (fetched.some(record => record.kind === 'missing') || !validList) {
    result.reason = 'The published comparison index is incomplete for this parcel. You can check the original county records.';
  } else if (!comparables.length) {
    result.reason = 'The dated subject record is available. No comparable met all verification checks in this dataset.';
  } else if (comparables.length !== rawIds.length) {
    result.reason = 'Some candidate records were unavailable or did not meet the comparison criteria.';
  }
  return result;
}

export async function readDatedEvidence(subject, { includeStaticShards = false } = {}) {
  const id = parcelId(subject?.id);
  if (!id) return unavailable('Confirm a county parcel ID to check the dated appraisal roll.');
  const hosted = storageBase();
  const hostedResult = hosted ? await readProfiles(id, shardReader(new URL(legacyRoll.year + '/', hosted))) : null;
  if (hostedResult?.status === 'verified') return hostedResult;
  // Enable only on deployments that include evidence/2026/*.json at the site.
  if (includeStaticShards) {
    const fallback = await readProfiles(id, shardReader(new URL('./evidence/' + legacyRoll.year + '/', import.meta.url)));
    if (fallback.status === 'verified' || !hostedResult) return fallback;
  }
  return hostedResult || unavailable('The source for dated appraisal evidence is not configured on this deployment.');
}
