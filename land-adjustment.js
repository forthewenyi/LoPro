import { amount } from './ui.js?v=2';

// Never infer a county adjustment from geography, a missing key or a price
// ratio. The index is only applicable to the matching December 2026 roll.
const sites = new Set(['Greenbelt','Terrain','Detention Pond','Creek','Lake View']);
function compatible(row) {
  return row?.year === 2026 && (row.sourceId === 'tcad_2026_supp_dec' ||
    /^tcad_20261201-[0-9a-f]{12}$/.test(row.sourceId));
}

export function adjustmentFor(row, index) {
  if (!compatible(row) || !index || !Object.hasOwn(index,row.id)) return null;
  const entry = index[row.id];
  if (!Array.isArray(entry) || entry.length!==3) return null;
  const [value, factor, name] = entry;
  if (value !== row.landValue || !Number.isFinite(factor) || factor<=0 || factor===1 ||
      factor>=10 || !sites.has(name)) return null;
  const pct = +(Math.abs(factor-1)*100).toFixed(2)+'%';
  const label = pct+' '+name;
  const direction = factor>1 ? 'increased' : 'reduced';
  const description = 'TCAD’s December 2026 special export shows “'+name+'” at '+factor.toFixed(2)+
    '×. That '+direction+' the land component from approximately '+amount(Math.round(value/factor))+' to '+amount(value)+'.';
  return {factor, name, label, description, direction};
}

export async function readAdjustment(row, peers=[]) {
  if (!compatible(row)) return null;
  const result = await fetch(new URL('./data/land-adjustments-2026.json',import.meta.url),
    {signal:AbortSignal.timeout(6000),credentials:'omit',referrerPolicy:'no-referrer'});
  if (!result.ok) return null;
  const index = await result.json();
  const home = adjustmentFor(row,index);
  if (!home) return null;
  if (home.name === 'Greenbelt') home.index = index;
  home.peers = new Map();
  for (const peer of peers) {
    const info = adjustmentFor({...row,id:peer.id,landValue:peer.land},index);
    if (info) home.peers.set(peer.id,info);
  }
  return home;
}
