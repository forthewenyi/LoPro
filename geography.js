import { queryUrl } from './parcel.js?v=6';
import { austinToday } from './protest-timeline.js?v=2';

// A small-area projection for a subdivision. GIS lot outlines show location;
// only the matching dated roll supplies dollar figures.
export function feetBetween(a,b) {
  return Math.hypot((b.lon-a.lon)*Math.cos(a.lat*Math.PI/180), b.lat-a.lat)*364813;
}

export function parcelShape(feature) {
  const a = feature?.attributes;
  const rings = feature?.geometry?.rings;
  if (!Number.isSafeInteger(a?.PROP_ID) || a.PROP_ID <= 0 || !Array.isArray(rings) || !rings.length) return null;
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4 || ring.some(p => !Array.isArray(p) ||
        !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || p[0] < -99 || p[0] > -96 || p[1] < 29 || p[1] > 32) ||
        ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]) return null;
  }
  const address = String(a.situs_address || '').trim().replace(/\s+/g,' ').replace(/ \d{5}(-\d{4})?$/,'')
    .replace(/\b(PATH|RD|DR|LN|ST|CT|CV|WAY) \1$/i,'$1');
  const date = Number.isFinite(a.deed_date) && a.deed_date > 0 && a.deed_date < 8640000000000000 ?
    new Date(a.deed_date).toISOString().slice(0,10) : '';
  const xs = rings[0].map(p=>p[0]), ys = rings[0].map(p=>p[1]);
  return { id:String(a.PROP_ID), address, zip:String(a.situs_zip || '').trim().slice(0,5), rings, date, deed:String(a.deed_num || '').trim(),
    residential:a.land_state_cd?.trim() === 'A1',
    // Require a specific park notation. Subdivision and street names can include "Park".
    park:/\(PARK\)\s*$/i.test(a.legal_desc || '') && a.land_state_cd?.trim() !== 'A1',
    lat:(Math.min(...ys)+Math.max(...ys))/2, lon:(Math.min(...xs)+Math.max(...xs))/2 };
}

// Identical edge endpoints in either order. A shared corner never counts.
// Misaligned digitizations and edges split on just one polygon may be missed.
function edges(lot) {
  const keys = [];
  for (const ring of lot.rings) {
    for (let i=1;i<ring.length;i++) {
      const a = ring[i-1].join(','), b = ring[i].join(',');
      if (a !== b) keys.push(a < b ? a+'|'+b : b+'|'+a);
    }
  }
  return keys;
}

export function analyzeSubdivision(data,id) {
  if (data?.error || data?.exceededTransferLimit || data?.spatialReference?.wkid !== 4326 ||
      !Array.isArray(data.features) || !data.features.length || data.features.length > 500) return null;
  const lots = new Map();
  const parkEdges = new Map();
  for (const feature of data.features) {
    const lot = parcelShape(feature);
    if (!lot || lots.has(lot.id)) return null;
    lots.set(lot.id,lot);
    if (lot.park) for (const edge of edges(lot)) parkEdges.set(edge,lot.id);
  }
  const home = lots.get(id);
  if (!home) return null;
  for (const lot of lots.values()) {
    lot.distance = Math.round(feetBetween(home,lot));
    lot.parkIds = lot.park ? [] : [...new Set(edges(lot).map(key=>parkEdges.get(key)).filter(Boolean))];
  }
  return {home,lots};
}

export async function loadSubdivision(parcel) {
  const code = parcel.subdivisionCode;
  if (!/^[A-Z0-9_-]{1,10}$/i.test(code || '') || !/^\d+$/.test(parcel.id)) return null;
  const params = new URLSearchParams({
    where:"abs_subdv_cd = '"+code+"'",
    outFields:'PROP_ID,situs_address,situs_zip,land_state_cd,legal_desc,deed_date,deed_num',
    returnGeometry:'true',outSR:'4326',geometryPrecision:'7',resultRecordCount:'501',f:'json',
  });
  const response = await fetch(queryUrl+'?'+params,{signal:AbortSignal.timeout(9000), credentials:'omit',referrerPolicy:'no-referrer'});
  if (!response.ok) return null;
  return analyzeSubdivision(await response.json(),parcel.id);
}

export function landPattern(map,row,peers) {
  if (!map || !row?.peerCount || row.id !== map.home.id || peers.length !== row.peerCount ||
      peers.some(p=>!map.lots.has(p.id))) return null;
  const subject = {...map.home,land:row.landValue,market:row.market};
  const matches = peers.map(p=>({...map.lots.get(p.id),land:p.land,market:p.market}));
  const parkId = subject.parkIds.length === 1 ? subject.parkIds[0] : null;
  const shared = parkId ? matches.filter(p=>p.parkIds.includes(parkId)) : [];
  const lower = matches.filter(p=>p.land < row.landValue);
  const equal = matches.filter(p=>p.land === row.landValue);
  const distinctGroups = parkId && lower.length > 0 && equal.length > 0 &&
    lower.length+equal.length === matches.length &&
    lower.every(p=>!p.parkIds.includes(parkId)) && equal.every(p=>p.parkIds.includes(parkId));
  return {subject, matches, parkId, shared, lower, equal, distinctGroups, year:row.year, lotSqFt:row.lotSqFt};
}

export function locationFinding(pattern, adjustment) {
  if (!pattern?.parkId) return '';
  const {parkId, shared, lower, subject, distinctGroups, matches} = pattern;
  const attached = shared.filter(p=>p.land < subject.land).length;
  if (distinctGroups) {
    const confirmed = adjustment && shared.every(p=>{
      const other = adjustment.peers.get(p.id);
      return other?.name === adjustment.name && other.factor === adjustment.factor;
    });
    const same = shared.length === 1 ? 'the one equal-value match' : 'all '+shared.length+' equal-value matches';
    const cheaper = lower.length === 1 ? 'The lower-valued lot does not share that edge.' :
      'None of the '+lower.length+' lower-valued lots share that edge.';
    return 'Your lot and '+same+' border park parcel '+parkId+
      (confirmed ? ' and have the same TCAD adjustment. ' : '. ')+cheaper;
  }
  return 'Your lot shares a mapped edge with park parcel '+parkId+'. Of '+matches.length+' matching lots, '+
    shared.length+' share this park boundary and '+attached+' of those have lower land values.';
}

export function recentDeeds(map,year,asOf=austinToday().toISOString().slice(0,10)) {
  if (!map) return [];
  return [...map.lots.values()].filter(p=>p.residential && p.address && p.id !== map.home.id &&
    p.date >= (year-1)+'-01-01' && p.date < year+'-07-01' && p.date <= asOf)
    .sort((a,b) => b.date.localeCompare(a.date) || a.distance-b.distance);
}
