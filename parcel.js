import { parseEntityCodes } from './tax-districts.js';

export const queryUrl = 'https://gis.traviscountytx.gov/server1/rest/services/Boundaries_and_Jurisdictions/TCAD/MapServer/0/query';
const districtSearch = 'https://traviscad.org/propertysearch';
const fields = [
  'PROP_ID', 'situs_address', 'situs_num', 'situs_street_prefx', 'situs_street',
  'situs_street_suffix', 'situs_zip', 'abs_subdv_cd', 'sub_dec', 'land_state_cd',
  'land_type_desc', 'tcad_acres', 'GIS_acres', 'legal_acre', 'F1year_imprv', 'market_value', 'appraised_val', 'assessed_val', 'entities', 'hyperlink',
];
const abbreviations = {
  NORTH:'N', SOUTH:'S', EAST:'E', WEST:'W', NORTHEAST:'NE', NORTHWEST:'NW', SOUTHEAST:'SE', SOUTHWEST:'SW',
  STREET:'ST', AVENUE:'AVE', ROAD:'RD', DRIVE:'DR', LANE:'LN', BOULEVARD:'BLVD', COURT:'CT', CIRCLE:'CIR',
  TERRACE:'TER', PLACE:'PL', WAY:'WAY', PARKWAY:'PKWY', HIGHWAY:'HWY', TRAIL:'TRL', SQUARE:'SQ', LOOP:'LOOP',
  APARTMENT:'UNIT', APT:'UNIT', SUITE:'UNIT', STE:'UNIT', BUILDING:'BLDG',
};

function clean(value) {
  return value == null ? '' : String(value).trim();
}

export function normalizedAddress(raw) {
  return clean(raw).toUpperCase().replace(/[.']/g, '').replace(/[,]/g, ' ')
    .replace(/#/g, ' UNIT ').trim().split(/\s+/).map(word => abbreviations[word] || word).join(' ');
}

const directions = new Set(['N','S','E','W','NE','NW','SE','SW']);
const streetTypes = new Set(['ST','AVE','RD','DR','LN','BLVD','CT','CIR','TER','PL','WAY','PKWY','HWY','TRL','SQ','LOOP',
  'ALY','BEND','BND','COVE','CV','CROSSING','XING','EXPY','PASS','PATH','PT','RUN','SPUR','TRCE','VW']);

function withoutPostalCode(value, zip) {
  const words = clean(value).split(/\s+/);
  const unitMarker = /^(?:#|APT|APARTMENT|UNIT|SUITE|STE|BLDG|BUILDING)\.?$/i.test(words.at(-2) || '');
  if (!unitMarker && /^\d{5}(?:-\d{4})?$/.test(words.at(-1)) && words.at(-1).slice(0,5) === zip) words.pop();
  return words.join(' ');
}

export function addressAlternatives(address) {
  const words = address.split(' ');
  const house = words.shift();
  const unitIndex = words.findIndex(word => word === 'UNIT' || word === 'BLDG');
  const unit = unitIndex === -1 ? [] : words.splice(unitIndex);
  const candidates = [address];
  // Some county streets carry a directional prefix where the mailing address uses a suffix.
  // Reorder only an unambiguous direction on a street without a conventional designator.
  if (words.length > 1 && !words.some(word => streetTypes.has(word)) &&
      words.filter(word => directions.has(word)).length === 1) {
    if (directions.has(words[0])) words.push(words.shift());
    else if (directions.has(words.at(-1))) words.unshift(words.pop());
    candidates.push([house, ...words, ...unit].join(' '));
  }
  return candidates;
}

function numeric(value) {
  if (value == null || clean(value) === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function sqlString(value) {
  return "'" + value.replace(/'/g, "''") + "'";
}

async function fetchRows(where, pageSize) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  const rows = [];
  try {
    let offset = 0;
    while (true) {
      const params = new URLSearchParams({
        where, outFields:fields.join(','), returnGeometry:'false', f:'json',
        orderByFields:'OBJECTID ASC', resultRecordCount:String(pageSize), resultOffset:String(offset),
      });
      const response = await fetch(queryUrl + '?' + params, {
        signal: controller.signal, credentials:'omit', referrerPolicy:'no-referrer',
      });
      if (!response.ok) throw new Error('County service is unavailable.');
      const data = await response.json();
      if (data.error || !Array.isArray(data.features)) throw new Error('County response is unavailable.');
      rows.push(...data.features.map(feature => feature.attributes).filter(Boolean));
      if (!data.exceededTransferLimit || data.features.length === 0) return rows;
      offset += data.features.length;
    }
  } finally {
    clearTimeout(timeout);
  }
}

function officialRecord(raw) {
  try {
    const url = new URL(raw);
    const allowed = ['traviscad.org', 'traviscadonline.org', 'travis.prodigycad.com', 'stage.travis.prodigycad.com'];
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
        allowed.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) {
      url.protocol = 'https:';
      return url.href;
    }
  } catch { /* Some county parcels do not have an individual record link. */ }
  return districtSearch;
}

function lotAcreage(row) {
  for (const [field, source] of [['tcad_acres','TCAD'], ['GIS_acres','County GIS']]) {
    const acres = numeric(row[field]);
    if (acres > 0) return {acres, acresSource:source};
  }
  // Legal acreage is free text. Use an unambiguous positive acreage only.
  const legal = /^(\d+(?:\.\d+)?|\.\d+)\s*(?:AC(?:RE)?S?\.?)?$/i.exec(clean(row.legal_acre));
  const value = legal ? numeric(legal[1]) : null;
  return value > 0 ? {acres:value, acresSource:'Legal record'} : {acres:null, acresSource:null};
}

function fromAttributes(row) {
  const street = [row.situs_num, row.situs_street_prefx, row.situs_street, row.situs_street_suffix].map(clean).filter(Boolean).join(' ');
  const improvement = numeric(row.F1year_imprv);
  return {
    id:clean(row.PROP_ID), address:withoutPostalCode(row.situs_address, clean(row.situs_zip).slice(0,5)) || street, zip:clean(row.situs_zip),
    subdivision:clean(row.sub_dec), subdivisionCode:clean(row.abs_subdv_cd),
    ...lotAcreage(row), improvementYear:improvement >= 1600 && improvement <= new Date().getFullYear() + 1 ? improvement : null,
    marketValue:numeric(row.market_value), appraisedValue:numeric(row.appraised_val), recordUrl:officialRecord(row.hyperlink),
    assessedValue:numeric(row.assessed_val), entityCodes:parseEntityCodes(row.entities),
    landCode:clean(row.land_state_cd).toUpperCase(), landType:clean(row.land_type_desc).toUpperCase(),
  };
}

function matchesAddress(row, alternatives, zip) {
  const countyAddress = normalizedAddress(withoutPostalCode(row.situs_address, zip));
  const structured = normalizedAddress([row.situs_num, row.situs_street_prefx, row.situs_street, row.situs_street_suffix].map(clean).filter(Boolean).join(' '));
  if (clean(row.situs_zip).slice(0,5) !== zip) return false;
  return alternatives.some(requested => {
    if (countyAddress === requested) return true;
    // Only the full situs address can establish a specific unit. The structured fields omit units.
    return !/ (?:UNIT|BLDG) /.test(requested) && (structured === requested ||
      countyAddress.startsWith(requested + ' UNIT ') || countyAddress.startsWith(requested + ' BLDG '));
  });
}

export async function searchParcels(address, zipCode) {
  const zip = clean(zipCode);
  const requested = normalizedAddress(withoutPostalCode(address, zip));
  const house = /^([0-9]+[A-Z]?(?:-[0-9A-Z]+)?)\s+\S/.exec(requested);
  if (!house || requested.length > 150 || !/^\d{5}$/.test(zip)) return [];
  const rows = await fetchRows('situs_num = ' + sqlString(house[1]) + ' AND situs_zip LIKE ' + sqlString(zip + '%'), 250);
  const alternatives = addressAlternatives(requested);
  const parcels = new Map();
  for (const row of rows) {
    if (!matchesAddress(row, alternatives, zip) || !clean(row.PROP_ID)) continue;
    const parcel = fromAttributes(row);
    parcels.set(parcel.id, parcel);
  }
  return Array.from(parcels.values());
}

function residential(parcel) {
  // Texas category A1 is single-family residential. Descriptions cover local code variants.
  return parcel.landCode === 'A1' || /SINGLE[ -]?FAMILY|RESIDENTIAL (?:LOT|HOMESITE)|^RESIDENTIAL$/.test(parcel.landType || '');
}

function similarity(subject, lead) {
  const hasSize = subject.acres > 0 && lead.acres > 0;
  const hasYear = subject.improvementYear != null && lead.improvementYear != null;
  if (!hasSize && !hasYear) return Infinity;
  const sizeDifference = hasSize ? Math.abs(Math.log(lead.acres / subject.acres)) : 0;
  const yearDifference = hasYear ? Math.abs(lead.improvementYear - subject.improvementYear) : 0;
  if (sizeDifference > Math.log(2) || yearDifference > 30) return Infinity;
  return (hasSize ? sizeDifference / Math.log(2) : 1.1) + (hasYear ? yearDifference / 30 : 1.1);
}

export async function findComparables(subject) {
  const code = clean(subject?.subdivisionCode);
  if (!code || code.length > 10 || !/^\d+$/.test(clean(subject.id))) return [];
  if ((subject.landCode || subject.landType) && !residential(subject)) return [];
  const rows = await fetchRows('abs_subdv_cd = ' + sqlString(code) + ' AND PROP_ID <> ' + subject.id, 750);
  const candidates = new Map();
  for (const row of rows) {
    const parcel = fromAttributes(row);
    if (!parcel.id || parcel.id === clean(subject.id) || !parcel.address || parcel.subdivisionCode !== code || !residential(parcel)) continue;
    const score = similarity(subject, parcel);
    if (Number.isFinite(score)) candidates.set(parcel.id, {parcel,score});
  }
  return Array.from(candidates.values()).sort((a,b) => a.score - b.score || a.parcel.id.localeCompare(b.parcel.id))
    .slice(0,3).map(candidate => candidate.parcel);
}

// Addresses are for finding the properties on TCAD. Only the dated roll
// supplies the comparison values. Never join undated GIS dollar amounts.
export async function peerAddresses(ids) {
  if (!ids.length || ids.length > 40 || ids.some(id => !/^\d{1,16}$/.test(id))) return new Map();
  const rows = await fetchRows('PROP_ID IN ('+ids.join(',')+')', 100);
  return new Map(rows.map(fromAttributes).map(p => [p.id, p.address.replace(/\b(PATH|RD|DR|LN|ST|CT|CV|WAY) \1$/i,'$1')]));
}

export async function findParcelById(id) {
  if (!/^[1-9]\d{0,11}$/.test(id)) return null;
  const rows = await fetchRows('PROP_ID = '+id, 10);
  if (rows.length !== 1 || clean(rows[0].PROP_ID) !== id) return null;
  const parcel = fromAttributes(rows[0]);
  return parcel.address && /^\d{5}/.test(parcel.zip) ? parcel : null;
}
