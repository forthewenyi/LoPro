import { parseAddressInput } from './address-input.js';
import { normalizedAddress, addressAlternatives } from './parcel.js?v=6';
import { austinToday } from './protest-timeline.js?v=2';

// Only explicit closed-sale price columns qualify. Ignore list prices and AVMs.
const columns = {
  address:['address','streetaddress','unparsedaddress','propertyaddress','fulladdress'],
  date:['closedate','closeddate','solddate','saledate','closingdate'],
  price:['closeprice','closedprice','soldprice','saleprice','closingprice'],
  area:['livingarea','livingareasqft','livingsqft','sqft','squarefeet','squarefootage'],
  yearBuilt:['yearbuilt','yrbuilt','builtyear'],
  lat:['latitude','lat'], lon:['longitude','lon','lng'],
  source:['source','datasource','salesource'], status:['status','standardstatus','mlsstatus'],
};

// Respect embedded commas, escaped quotes and line breaks inside quoted fields.
function* csvRows(text) {
  let row = [], field = '', quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const char = text[i] ?? '\n';
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i+1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === ',' || char === '\n' || char === '\r') {
      row.push(field.trim());
      field = '';
      closed = false;
      if (char !== ',') {
        if (row.some(Boolean)) yield row;
        row = [];
      }
    } else if (char === '"' && !field.trim() && !closed) {
      quoted = true;
    } else if (char === '"' || (closed && char.trim())) {
      throw new Error('Unexpected quote in the sales CSV. Check the export.');
    } else field += char;
  }
  if (quoted) throw new Error('Unclosed quote in the sales CSV.');
}

function isoDate(value) {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (us) value = us[3]+'-'+us[1].padStart(2,'0')+'-'+us[2].padStart(2,'0');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value+'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0,10) === value ? value : null;
}

function numeric(value) {
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value) ? Number(value.replaceAll(',','')) : NaN;
}

function addressKey(address) {
  const street = normalizedAddress(parseAddressInput(address).address);
  return addressAlternatives(street).sort()[0];
}

function coordinate(text, max) {
  if (!text) return null;
  return /^-?\d+(?:\.\d+)?$/.test(text) && Math.abs(Number(text)) <= max ? Number(text) : NaN;
}

export function parseSales(csv, {source = '', asOf = austinToday().toISOString().slice(0,10)} = {}) {
  if (typeof csv !== 'string' || csv.length > 5_000_000) throw new Error('Use a sales CSV under 5 MB.');
  const cutoff = isoDate(asOf);
  if (!cutoff) throw new Error('Invalid sales review date.');
  const rows = csvRows(csv.replace(/^\uFEFF/, ''));
  const header = (rows.next().value ?? []).map(name => name.toLowerCase().replace(/[^a-z0-9]/g,''));
  const index = {};
  for (const [key, aliases] of Object.entries(columns)) {
    const matches = header.flatMap((name, i) => aliases.includes(name) ? [i] : []);
    if (matches.length > 1) throw new Error('Keep only one '+aliases[0]+' column.');
    index[key] = matches[0];
  }
  if (['address','date','price','area','yearBuilt'].some(k => index[k] == null)) {
    throw new Error('Include Address, CloseDate, ClosePrice, LivingArea and YearBuilt. List prices and estimates cannot be used.');
  }
  if (index.source == null && !source.trim()) throw new Error('Include a Source column or enter the source of this export.');
  const unique = new Map();
  let total = 0;
  for (const row of rows) {
    total++;
    if (row.length !== header.length || (index.status != null && !/^(sold|closed)$/i.test(row[index.status]))) continue;
    const address = row[index.address];
    const date = isoDate(row[index.date]);
    const price = numeric(row[index.price].replace(/^\$\s*/, ''));
    const area = numeric(row[index.area]);
    const yearBuilt = /^\d{4}$/.test(row[index.yearBuilt]) ? Number(row[index.yearBuilt]) : NaN;
    const citation = row[index.source] || source.trim();
    const lat = coordinate(row[index.lat],90), lon = coordinate(row[index.lon],180);
    if (!date || date > cutoff || date < '1900-01-01' || !citation || citation.length > 500 ||
        address.length > 250 || !/^\d[\w-]*\s+\S/.test(address) ||
        !(price >= 1000 && price <= 100000000) || !(area >= 100 && area <= 100000) ||
        !(yearBuilt >= 1600 && yearBuilt <= Number(date.slice(0,4))) || Number.isNaN(lat) || Number.isNaN(lon)) continue;
    const sale = {address, date, price, area, yearBuilt, source:citation, lat, lon};
    const key = addressKey(address)+'|'+date;
    // Conflicting versions of one transaction must not produce a low-price match.
    const previous = unique.get(key);
    if (previous === null) continue;
    if (previous && ['price','area','yearBuilt','lat','lon'].some(k =>
      previous[k] != null && sale[k] != null && previous[k] !== sale[k])) unique.set(key, null);
    else if (!previous || (lat != null && lon != null)) unique.set(key, sale);
  }
  const sales = [...unique.values()].filter(Boolean);
  return {sales, skipped:total - sales.length};
}

function distance(a,b) {
  if (![a,b].every(p => Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 &&
      Number.isFinite(p.lon) && Math.abs(p.lon) <= 180)) return null;
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat-a.lat)*rad/2)**2 + Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lon-a.lon)*rad/2)**2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(Math.min(1,h)));
}

export function filterSales(sales, subject) {
  const {address, year, area, yearBuilt, market} = subject;
  if (typeof address !== 'string' || !address.trim() || !Number.isInteger(year) || year < 1900 || year > 2100 ||
      !Number.isFinite(area) || area <= 0 || !Number.isInteger(yearBuilt) || yearBuilt < 1600 || yearBuilt > year ||
      !Number.isFinite(market) || market <= 0) {
    throw new Error('Confirm the address, review year, living area, year built and market value first.');
  }
  const own = addressKey(address);
  const center = Date.UTC(year,0,1);
  const age = sale => Math.abs(Date.parse(sale.date)-center);
  const earliest = (year-1)+(subject.includeEarlier ? '-01-01' : '-07-01');
  const homes = new Map();
  for (const sale of sales) {
    if (sale.date < earliest || sale.date > year+'-07-01' ||
        Math.abs(sale.area-area) * 100 > area * 15 || Math.abs(sale.yearBuilt-yearBuilt) > 10) continue;
    const key = addressKey(sale.address);
    if (key === own) continue;
    // Count each home once. Prefer the sale closest to Jan 1 regardless of price.
    const previous = homes.get(key);
    if (!previous || age(sale) < age(previous) || (age(sale) === age(previous) && sale.date > previous.date)) homes.set(key, sale);
  }
  const matches = [], unlocated = [];
  for (const sale of homes.values()) {
    const distanceMiles = distance(subject, sale);
    const result = {...sale, distanceMiles, lower:sale.price < market};
    if (distanceMiles == null) unlocated.push(result);
    else if (distanceMiles <= 1) matches.push(result);
  }
  matches.sort((a,b) => a.distanceMiles-b.distanceMiles || age(a)-age(b));
  unlocated.sort((a,b) => age(a)-age(b));
  return {matches, unlocated, lower:matches.filter(s => s.lower), lowerUnlocated:unlocated.filter(s => s.lower)};
}
