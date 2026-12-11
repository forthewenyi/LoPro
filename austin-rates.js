// Tax year 2026 adopted rates and general residence homestead exemptions.
// Source: Travis County FY 2027 Budget in Brief, property tax summary.
export const rateSource = 'https://www.traviscountytx.gov/images/planning_budget/Docs/2027/FY_27_Budget_in_Brief--_English_FINAL.pdf#page=2';

const districts = [
  { name: 'Travis County', ratePer100: 0.386210, fraction: 0.20 },
  { name: 'City of Austin', ratePer100: 0.579948, fraction: 0.20 },
  { name: 'Central Health', ratePer100: 0.132863, fraction: 0.20 },
  { name: 'Austin ISD', ratePer100: 0.918400, fixed: 140000 },
  { name: 'Austin Community College', ratePer100: 0.103643, fraction: 0.01 },
];

// Only use for a homeowner who confirms these districts and exemption assumptions.
// An official bill/notice can override each taxable amount in the editor.
function taxable(value, hasHomestead, district) {
  if (!hasHomestead) return value;
  const exemption = district.fixed ?? Math.max(5000, value * district.fraction);
  return Math.max(0, Math.round((value - exemption) * 100) / 100);
}

export function austinRateRows(rateDistricts = districts) {
  return rateDistricts.map(({ name, ratePer100 }) => ({
    name, ratePer100, baselineTaxable: '', scenarioTaxable: '',
  }));
}

export function buildAustinScenario({
  baselineAppraised, scenarioAppraised, baselineHomestead, scenarioHomestead,
} = {}, rateDistricts = districts) {
  const validAmount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  if (!validAmount(baselineAppraised) || !validAmount(scenarioAppraised) ||
      typeof baselineHomestead !== 'boolean' || typeof scenarioHomestead !== 'boolean') return [];

  return rateDistricts.map(district => ({
    name: district.name,
    ratePer100: district.ratePer100,
    baselineTaxable: taxable(baselineAppraised, baselineHomestead, district),
    scenarioTaxable: taxable(scenarioAppraised, scenarioHomestead, district),
  }));
}
