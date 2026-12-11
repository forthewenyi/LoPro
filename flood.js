const url = 'https://maps.austintexas.gov/FloodPro/';
const service = 'https://maps.austintexas.gov/arcgis/rest/services/FloodPro/FloodPro/MapServer/';

function validRing(ring) {
  return Array.isArray(ring) && ring.length >= 4 && ring.every(p =>
    Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
    Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90) &&
    ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1];
}

// Check the parcel boundary, not a street address or the location of the house.
// FloodPro layer 7 lists study areas. Only report a negative result where
// both effective models cover the entire parcel, including its edges.
export async function checkFlood(rings) {
  if (!Array.isArray(rings) || !rings.length || !rings.every(validRing)) return null;
  const geometry = JSON.stringify({ rings });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  async function query(layer) {
    const params = new URLSearchParams({
      f:'json', where:'1=1', geometry, geometryType:'esriGeometryPolygon', inSR:'4326',
      returnGeometry:'false',
      ...(layer === 7
        ? {spatialRel:'esriSpatialRelWithin', outFields:'WATERSHED_NAME,REGULATORY_VERSION'}
        : {spatialRel:'esriSpatialRelIntersects', returnCountOnly:'true'}),
    });
    const endpoint = service + layer + '/query?' + params;
    if (endpoint.length > 7800) throw new Error('Parcel boundary too complex.');
    const response = await fetch(endpoint, {
      signal:controller.signal, credentials:'omit', referrerPolicy:'no-referrer',
    });
    if (!response.ok) throw new Error('FloodPro unavailable.');
    const data = await response.json();
    if (data.error || data.exceededTransferLimit) throw new Error('Incomplete flood data.');
    return data;
  }
  try {
    const [models, fema, city] = await Promise.all([query(7), query(8), query(9)]);
    if (!Array.isArray(models.features) ||
        ![fema.count, city.count].every(count => Number.isSafeInteger(count) && count >= 0)) return null;
    const areas = models.features.map(f => f.attributes);
    const name = areas.find(a => a.REGULATORY_VERSION === 'Eff_FEMA' &&
      areas.some(b => b.REGULATORY_VERSION === 'Eff_COA' && b.WATERSHED_NAME === a.WATERSHED_NAME))?.WATERSHED_NAME;
    if (typeof name !== 'string' || !name.trim()) {
      return {summary:'FloodPro coverage is unconfirmed for this parcel. Check the official map.', url};
    }
    const layers = [fema.count && 'FEMA', city.count && 'Austin fully developed'].filter(Boolean);
    const summary = layers.length
      ? 'The parcel intersects ' + layers.join(' and ') + ' floodplain mapping in the ' + name + ' watershed. Check the map for the building’s location.'
      : 'FloodPro shows no FEMA or city floodplain overlap for this parcel in the ' + name + ' watershed. Local flooding is still possible.';
    return {summary, url};
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
