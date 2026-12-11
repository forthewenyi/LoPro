// Geographic screening of the dated roll. Keep the public adjustment, not a
// price difference or proximity to open space, as the evidence for each rate.
import { queryUrl } from './parcel.js?v=6';
import { parcelShape } from './geography.js?v=2';
import { parseAddressInput } from './address-input.js';
import { adjustmentFor } from './land-adjustment.js?v=2';

export const percent = factor => +((factor-1)*100).toFixed(2)+'%';
export const miles = distance => distance.toFixed(2)+' mi';
export const recordUrl = id => 'https://travis.prodigycad.com/property-detail/'+id;
export const lotRules = 'Same land valuation method, lot size within 15% and estimated land value before the premium within 20%.';
export const houseRules = 'Living area within 15% and construction year within 10 years.';

function distance(a,b) {
  const rad = Math.PI/180;
  const h = Math.sin((a.lat-b.lat)*rad/2)**2 +
    Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((a.lon-b.lon)*rad/2)**2;
  return 7917.52*Math.asin(Math.sqrt(h));
}

function property(id,record,site) {
  if (!/^[1-9]\d{0,11}$/.test(id) || !Array.isArray(record) || record.length!==11 ||
      !Array.isArray(site) || site.length!==3 || site[2]!=='Greenbelt') return null;
  const [lot,method,landClass,hood,sub,lat,lon,area,built,grade,market] = record;
  const [land,factor] = site;
  const code = value => typeof value === 'string' && !!value.trim();
  if (![lot,land,market].every(n=>Number.isSafeInteger(n) && n>0) ||
      ![method,landClass,hood,sub].every(code) || !Number.isFinite(factor) || factor<=1 || factor>=10 ||
      !Number.isFinite(lat) || !Number.isFinite(lon) || lat<=29.9 || lat>=30.8 || lon<=-98.4 || lon>=-97.25) return null;
  if (!(area===null && built===null && grade===null) && !(Number.isFinite(area) && area>0 &&
      Number.isInteger(built) && built>=1600 && built<=2026 && code(grade))) return null;
  return {id,lot,method,landClass,hood,sub,lat,lon,area,built,grade,market,land,factor,base:land/factor};
}

// Compare all similar lots before filtering by premium so the count of equal
// and higher rates remains visible. Never treat a missing record as 0%.
export function compareGreenbelts(row,sites,records) {
  if (adjustmentFor(row,sites)?.name!=='Greenbelt' || !records || !Object.hasOwn(records,row.id)) return null;
  const home = property(row.id,records[row.id],sites[row.id]);
  if (!home || home.market!==row.market || home.lot!==row.lotSqFt || home.method!==row.landMethod ||
      home.landClass!==row.landClass || home.hood!==row.neighborhoodCode || home.sub!==row.subdivisionCode) return null;
  const lots = [];
  let neighbors = 0, lowerNeighbors = 0, total = 0;
  for (const [id,site] of Object.entries(sites)) {
    if (site?.[2]!=='Greenbelt' || site[1]<=1) continue;
    const other = property(id,records[id],site);
    if (!other) return null;
    total++;
    if (id===row.id) continue;
    if (other.hood===home.hood) {
      neighbors++;
      if (other.factor<home.factor) lowerNeighbors++;
    }
    if (other.method!==home.method || Math.abs(other.lot-home.lot)*100>home.lot*15 ||
        Math.abs(other.base-home.base)>home.base*0.20+1e-6) continue;
    other.similarHome = Boolean(home.area && other.area && Math.abs(other.area-home.area)*100<=home.area*15 &&
      Math.abs(other.built-home.built)<=10);
    other.distance = distance(home,other);
    lots.push(other);
  }
  if (total!==Object.keys(records).length) return null;
  lots.sort((a,b)=>a.distance-b.distance || Number(a.id)-Number(b.id));
  const mode = lots.some(p=>p.similarHome && p.factor<home.factor) ? 'homes' : 'lots';
  return {home,lots,total,neighbors,lowerNeighbors,mode,places:new Map()};
}

export function greenbeltResults(dataset,mode=dataset.mode,radius=Infinity,rate=null) {
  const {home,lots} = dataset;
  const pool = lots.filter(p=>p.distance<=radius && (mode==='lots' ||
    (p.similarHome && (mode==='homes' || mode==='grade' && p.grade===home.grade))));
  const lower = pool.filter(p=>p.factor<home.factor);
  const equal = pool.filter(p=>p.factor===home.factor).length;
  const matches = rate==null ? lower : lower.filter(p=>p.factor===rate);
  return {count:pool.length,lower,equal,higher:pool.length-lower.length-equal,matches};
}

async function readLocal(path) {
  const response = await fetch(new URL(path,import.meta.url),{
    credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('Map data unavailable');
  return response.json();
}

export async function loadGreenbelts(row,adjustment) {
  const [records,context] = await Promise.all([
    readLocal('./data/greenbelt-2026.json'),readLocal('./data/travis-context.json').catch(()=>null)
  ]);
  const dataset = compareGreenbelts(row,adjustment.index,records);
  if (!dataset) throw new Error('Greenbelt records could not be reconciled.');
  dataset.context = context && ['roads','boundary','water','labels'].every(k=>Array.isArray(context[k])) ? context : null;
  // Resolve only the first page of public addresses. Rating, locations,
  // filters and county record links still work if GIS is temporarily down.
  await loadPlaces(dataset,greenbeltResults(dataset).matches);
  return dataset;
}

export async function loadPlaces(dataset,matches) {
  const wanted = matches.filter(p=>!dataset.places.has(p.id)).slice(0,40);
  if (!wanted.length || wanted.some(p=>!/^\d+$/.test(p.id))) return;
  const params = new URLSearchParams({
    where:'PROP_ID IN ('+wanted.map(p=>p.id).join(',')+')',
    outFields:'PROP_ID,situs_address,situs_zip,abs_subdv_cd,sub_dec',
    returnGeometry:'true',outSR:'4326',geometryPrecision:'7',f:'json'
  });
  try {
    const result = await fetch(queryUrl+'?'+params,{
      credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(5000)
    });
    if (!result.ok) return;
    const data = await result.json();
    if (data.error || data.exceededTransferLimit || data.spatialReference?.wkid!==4326 ||
        !Array.isArray(data.features)) return;
    for (const p of wanted) {
      const found = data.features.filter(f=>String(f.attributes?.PROP_ID)===p.id);
      const lot = found.length===1 && parcelShape(found[0]);
      if (!lot || found[0].attributes.abs_subdv_cd?.trim()!==p.sub || distance(lot,p)>.1) continue;
      lot.address = parseAddressInput([lot.address,lot.zip].join(' ')).address;
      lot.subdivision = found[0].attributes.sub_dec?.trim();
      dataset.places.set(p.id,lot);
    }
  } catch { /* County IDs and dated map points remain available. */ }
}

// A bounded envelope of adjoining lots is purely a visual aid in the
// detail map. No neighboring values, addresses or ownership are requested.
export async function surroundingLots(group) {
  const xs = group.map(p=>p.lon), ys = group.map(p=>p.lat);
  const box = [Math.min(...xs)-.0017,Math.min(...ys)-.0015,Math.max(...xs)+.0017,Math.max(...ys)+.0015];
  if (box[2]-box[0]>.018 || box[3]-box[1]>.018) return [];
  const params = new URLSearchParams({where:'1=1',geometry:box.join(','),inSR:4326,outSR:4326,
    geometryType:'esriGeometryEnvelope',spatialRel:'esriSpatialRelIntersects',outFields:'PROP_ID',
    returnGeometry:'true',geometryPrecision:7,resultRecordCount:501,f:'json'});
  try {
    const res = await fetch(queryUrl+'?'+params,{
      signal:AbortSignal.timeout(5000),credentials:'omit',referrerPolicy:'no-referrer'
    });
    if (!res.ok) return [];
    const data=await res.json();
    if (data.error || data.exceededTransferLimit || data.spatialReference?.wkid!==4326 ||
        !Array.isArray(data.features) || data.features.length>500) return [];
    return data.features.map(parcelShape).filter(Boolean).flatMap(lot=>lot.rings);
  } catch { return []; }
}

export function comparisonText(dataset) {
  const {home,mode,places} = dataset;
  const {lower,count,equal,higher} = greenbeltResults(dataset);
  return ['December 2026 TCAD Greenbelt comparisons · '+percent(home.factor)+' on this property.',
    lotRules+(mode==='homes'?' '+houseRules:''),
    lower.length+' lower, '+equal+' equal and '+higher+' higher among '+count+' other matches.',
    dataset.lowerNeighbors+' of '+dataset.neighbors+' other indexed Greenbelt lots in appraisal neighborhood '+home.hood+' have a lower rate.',
    'Closest lower premiums across Travis County. Check location, access, views and base values before relying on these leads.',
    ...lower.slice(0,5).map(p=>[places.get(p.id)?.address || '',recordUrl(p.id),miles(p.distance),percent(p.factor),
      p.lot+' sq ft lot','Land $'+p.land,'Neighborhood '+p.hood].filter(Boolean).join(' · '))];
}

export function greenbeltCSV(dataset,matches) {
  const rows = [['Role','TCAD year','Property ID','Current GIS street if loaded','Miles from subject','Greenbelt premium',
    'Land USD','Estimated base land USD','Lot sq ft','Living sq ft','Year built','Building class','Land class','Neighborhood',
    'Subdivision','Land method','Whole market USD','Latitude','Longitude','TCAD record','TCAD export source']];
  for (const p of [dataset.home,...matches]) {
    rows.push([p===dataset.home?'Subject':'Comparison',2026,p.id,dataset.places.get(p.id)?.address || '',
      (p.distance || 0).toFixed(2),percent(p.factor),p.land,Math.round(p.base),p.lot,p.area,p.built,p.grade,p.landClass,
      p.hood,p.sub,p.method,p.market,p.lat,p.lon,recordUrl(p.id),'https://traviscad.org/publicinformation/']);
  }
  function quote(value) {
    let text = String(value ?? '');
    if (typeof value === 'string' && /^\s*[=+@-]/.test(text)) text = "'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  }
  return rows.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n';
}
