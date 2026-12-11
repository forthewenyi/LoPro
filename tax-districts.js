import { austinRateRows, rateSource } from './austin-rates.js?v=2';

export const districtRateSource = rateSource;

// Local TCAD taxing-unit codes, distinct from state taxing-unit identifiers.
// https://services.austintexas.gov/edims/document.cfm?id=486683#page=20
const districtNames = new Map([
  ['01','Austin ISD'], ['02','City of Austin'], ['03','Travis County'],
  ['2J','Central Health'], ['68','Austin Community College'],
]);
const rates = new Map(austinRateRows().map(row => [row.name,row.ratePer100]));

export function parseEntityCodes(raw) {
  if (typeof raw !== 'string') return [];
  return [...new Set(raw.trim().toUpperCase().split(/[\s,;|/]+/).filter(Boolean))];
}

export function resolveDistrictRates(codes) {
  const districts = [];
  const unknownCodes = [];
  for (const code of new Set(codes)) {
    // The appraisal district appears in the entity list with a zero levy.
    if (code === '0A') continue;
    const name = districtNames.get(code);
    if (name) districts.push({name,ratePer100:rates.get(name)});
    else unknownCodes.push(code);
  }
  const complete = codes.includes('03') && districts.length > 1 && !unknownCodes.length;
  return {districts,unknownCodes,complete};
}
