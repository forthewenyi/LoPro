import { supabasePublicConfig } from './supabase-public-config.js';

export const legacyRoll = {
  sourceId: 'tcad_2026_supp_dec',
  year: 2026,
  sourceLabel: 'TCAD 2026 Supplemental Appraisal Roll Export, December 2026',
  sourceUrl: 'https://traviscad.org/wp-content/largefiles/travis_SUPP%20337_2026_WEBSITE%20EXPORT_Renamed.zip',
};
const columns = [
  'property_id', 'tax_year', 'subdivision_code', 'neighborhood_code', 'land_method', 'land_class',
  'lot_sqft', 'land_value', 'market_value', 'appraised_value', 'assessed_value', 'homestead_applied',
  'peer_count', 'lower_count', 'equal_count', 'higher_count', 'median_land_value', 'lower_tier_value',
  'lower_tier_count', 'source_id',
];

function count(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

export function parcelId(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const value = String(raw);
  return /^\d{1,16}$/.test(value) && count(Number(value)) && Number(value) > 0 ? String(Number(value)) : null;
}

export function normalizeLand(row, id, source) {
  const { year, sourceId, sourceLabel, sourceUrl } = source;
  if (!row || columns.some(col => !Object.hasOwn(row, col)) ||
      parcelId(row.property_id) !== id || row.tax_year !== year || row.source_id !== sourceId) return null;
  const textKeys = [row.subdivision_code, row.neighborhood_code, row.land_method, row.land_class];
  if (!textKeys.every(value => typeof value === 'string' && value.trim())) return null;
  if (![row.lot_sqft, row.land_value, row.market_value, row.appraised_value].every(n => count(n) && n > 0) ||
      !count(row.assessed_value) || ![true, false, null].includes(row.homestead_applied)) return null;
  const { peer_count: total, lower_count: lower, equal_count: equal, higher_count: higher,
    median_land_value: median, lower_tier_value: tier, lower_tier_count: frequency } = row;
  if (![total, lower, equal, higher, frequency].every(count) ||
      lower + equal + higher !== total || frequency > lower) return null;
  if (total ? !Number.isFinite(median) || median < 0 : median !== null) return null;
  if (lower ? !frequency || !count(tier) || tier >= row.land_value : frequency !== 0 || tier !== null) return null;

  return {
    id, year, kind: 'land_peer_group',
    subdivisionCode: row.subdivision_code.trim(), neighborhoodCode: row.neighborhood_code.trim(),
    landMethod: row.land_method.trim(), landClass: row.land_class.trim(),
    lotSqFt: row.lot_sqft, landValue: row.land_value, market: row.market_value,
    appraised: row.appraised_value, assessed: row.assessed_value, homesteadApplied: row.homestead_applied,
    peerCount: total, lowerCount: lower, equalCount: equal, higherCount: higher,
    medianLandValue: median, lowerTierValue: tier, lowerTierCount: frequency,
    sourceId, sourceLabel, sourceUrl,
    // This export records appraisal facts. Group statistics are calculated
    // from its rows. A transaction, error or tax saving needs separate evidence.
    verification: {
      countyRecord: true, peerCounts: 'computed_from_roll', closedSale: false,
      recordError: false, missingExemption: false, indicatedValue: false, finalSavings: false,
    },
  };
}

export async function readCaseEvidence(subject, selectedYear) {
  const id = parcelId(subject?.id);
  const year = /^(?:19|20|21)\d{2}$/.test(String(selectedYear)) ? Number(selectedYear) : null;
  const base = {
    year, rows: [], sourceUrl: year === legacyRoll.year ? legacyRoll.sourceUrl : 'https://traviscad.org/publicinformation',
    sourceLabel: year === legacyRoll.year ? legacyRoll.sourceLabel : 'TCAD appraisal roll exports',
  };
  if (!id || !year) {
    return { ...base, status: 'unavailable', reason: 'Confirm a parcel and tax year to look up its county evidence.' };
  }
  if (year !== legacyRoll.year) {
    return { ...base, status: 'empty', reason: 'This tax year is outside the published land comparison dataset.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const project = new URL(supabasePublicConfig.projectUrl);
    if (project.protocol !== 'https:' || !project.hostname.endsWith('.supabase.co') || project.username ||
        project.password || project.port || !supabasePublicConfig.publishableKey?.startsWith('sb_publishable_')) {
      throw new Error('Invalid public project configuration.');
    }
    const url = new URL('/rest/v1/parcel_evidence', project.origin);
    url.searchParams.set('select', columns.join(','));
    url.searchParams.set('property_id', 'eq.' + id);
    url.searchParams.set('tax_year', 'eq.' + year);
    url.searchParams.set('limit', '2');
    const response = await fetch(url, {
      headers: { apikey: supabasePublicConfig.publishableKey, Accept: 'application/json' },
      signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw new Error('Lookup failed.');
    const data = await response.json();
    if (!Array.isArray(data) || data.length > 1) throw new Error('Unexpected response.');
    if (!data.length) return { ...base, status: 'empty', reason: 'This parcel has no published land comparison row for the selected year.' };
    const row = normalizeLand(data[0], id, legacyRoll);
    if (!row) {
      return { ...base, status: 'unavailable', reason: 'The parcel or source fields could not be verified for this year.' };
    }
    return { ...base, status: 'available', rows: [row], reason: '' };
  } catch {
    return { ...base, status: 'unavailable', reason: 'The land comparison data could not be loaded. Try the lookup again.' };
  } finally {
    clearTimeout(timer);
  }
}
