import { supabasePublicConfig } from './supabase-public-config.js';
import { peerAddresses } from './parcel.js?v=6';

// Only display a complete cohort. A list of just the cheaper parcels would
// give a misleading impression of the evidence.
export function verifyPeers(row, records) {
  if (!Array.isArray(records) || !row.peerCount || records.length !== row.peerCount || records.length > 40) return [];
  const seen = new Set([row.id]);
  const peers = [];
  for (const record of records) {
    if (!Array.isArray(record)) return [];
    const [id, land, market] = record;
    if (![id, land, market].every(n => Number.isSafeInteger(n) && n > 0) || seen.has(String(id))) return [];
    seen.add(String(id));
    peers.push({id:String(id), land, market});
  }
  if (peers.filter(p => p.land < row.landValue).length !== row.lowerCount ||
      peers.filter(p => p.land === row.landValue).length !== row.equalCount ||
      peers.filter(p => p.land === row.lowerTierValue).length !== row.lowerTierCount) return [];
  return peers.sort((a,b) => a.land - b.land || Number(a.id) - Number(b.id));
}

async function legacyPeers(row) {
  const { projectUrl, publishableKey } = supabasePublicConfig;
  const url = new URL('/rest/v1/parcel_evidence',projectUrl);
  const filters = {
    tax_year:row.year, source_id:row.sourceId, subdivision_code:row.subdivisionCode,
    neighborhood_code:row.neighborhoodCode, land_method:row.landMethod, land_class:row.landClass, lot_sqft:row.lotSqFt,
  };
  for (const [key,value] of Object.entries(filters)) url.searchParams.set(key,'eq.'+value);
  url.searchParams.set('property_id','neq.'+row.id);
  url.searchParams.set('select','property_id,land_value,market_value');
  url.searchParams.set('limit','41');
  const response = await fetch(url, {
    headers:{apikey:publishableKey}, signal:AbortSignal.timeout(6500), credentials:'omit', referrerPolicy:'no-referrer',
  });
  if (!response.ok) return [];
  return (await response.json()).map(r => [r.property_id,r.land_value,r.market_value]);
}

export async function loadLotPeers(row, records, mapRequest) {
  if (!row?.peerCount || row.peerCount > 40) return [];
  if (row.sourceId === 'tcad_2026_supp_dec') records = await legacyPeers(row);
  const peers = verifyPeers(row,records);
  const map = await mapRequest;
  if (map && peers.every(p=>map.lots.has(p.id))) return peers.map(p=>({...p,address:map.lots.get(p.id).address}));
  const addresses = await peerAddresses(peers.map(p => p.id)).catch(() => new Map());
  return peers.map(p => ({...p,address:addresses.get(p.id) || ''}));
}
