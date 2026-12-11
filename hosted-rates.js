import { supabasePublicConfig } from './supabase-public-config.js';

const districtNames = ['Travis County', 'City of Austin', 'Central Health', 'Austin ISD', 'Austin Community College'];
const columns = 'tax_year,district,rate_per_100,exemption_fraction,exemption_fixed,percentage_floor,source_url';
const source = 'https://www.traviscountytx.gov/images/planning_budget/Docs/2027/FY_27_Budget_in_Brief--_English_FINAL.pdf#page=2';

function asDistrict(row) {
  if (!row || row.tax_year !== 2026 || !districtNames.includes(row.district) || row.source_url !== source) return null;
  const ratePer100 = row.rate_per_100;
  if (!Number.isFinite(ratePer100) || ratePer100 <= 0 || ratePer100 > 10) return null;
  if (row.district === 'Austin ISD') {
    if (!Number.isFinite(row.exemption_fixed) || row.exemption_fixed <= 0 ||
        row.exemption_fraction !== null || row.percentage_floor !== null) return null;
    return {name: row.district, ratePer100, fixed: row.exemption_fixed};
  }
  if (!Number.isFinite(row.exemption_fraction) || row.exemption_fraction <= 0 || row.exemption_fraction > 1 ||
      row.exemption_fixed !== null || row.percentage_floor !== 5000) return null;
  return {name: row.district, ratePer100, fraction: row.exemption_fraction};
}

export async function loadAustinRates(config = supabasePublicConfig) {
  if (!config?.projectUrl || !config.publishableKey?.startsWith('sb_publishable_')) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const project = new URL(config.projectUrl);
    if (project.protocol !== 'https:' || !project.hostname.endsWith('.supabase.co') ||
        project.username || project.password || project.port) return null;
    const url = new URL('/rest/v1/tax_rates', project.origin);
    url.searchParams.set('select', columns);
    url.searchParams.set('tax_year', 'eq.2026');
    url.searchParams.set('district', 'in.(' + districtNames.map(name => '"' + name + '"').join(',') + ')');
    const response = await fetch(url, {
      headers: {apikey: config.publishableKey, Accept: 'application/json'},
      signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    if (!response.ok) return null;
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length !== districtNames.length) return null;
    const districts = new Map();
    for (const row of rows) {
      const district = asDistrict(row);
      if (!district || districts.has(district.name)) return null;
      districts.set(district.name, district);
    }
    return districtNames.map(name => districts.get(name));
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
