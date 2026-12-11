// Postal cities used in and around Travis County. A city name by itself may
// also be part of a street, so only remove it in a mailing-address suffix.
const citySuffix = /([,\s]+)(?:Austin|Bee Cave|Briarcliff|Buda|Cedar Park|Coupland|Creedmoor|Del Valle|Driftwood|Dripping Springs|Elgin|Hornsby Bend|Hutto|Jonestown|Lago Vista|Lakeway|Leander|Manchaca|Manor|Mustang Ridge|Pflugerville|Point Venture|Rollingwood|Round Rock|San Leanna|Spicewood|Sunset Valley|The Hills|Volente|Webberville|Wells Branch|West Lake Hills)\.?$/i;
const unitMarker = /(?:#|\b(?:apt|apartment|unit|ste|suite|bldg|building)\.?)\s*$/i;
const streetNumberOnly = /^\d[\w-]*(?:\s+(?:N|S|E|W|NE|NW|SE|SW|North|South|East|West|Avenue|Via|Calle|Camino))?$/i;

function zip5(value) {
  return /^\d{5}(?:-\d{4})?$/.test(value) ? value.slice(0, 5) : value;
}

export function parseAddressInput(raw, zip) {
  let address = String(raw ?? '').trim().replace(/[\r\n]+/g, ', ');
  const explicitZip = zip5(String(zip ?? '').trim());
  // A country is optional in a mailing label copied from maps.
  address = address.replace(/[,\s]+(?:U\.?S\.?A\.?|United States(?: of America)?)$/i, '').trimEnd();
  const postal = /[,\s]+(\d{5}(?:-\d{4})?)$/.exec(address);
  let embeddedZip = '';
  if (postal && !unitMarker.test(address.slice(0, postal.index))) {
    embeddedZip = zip5(postal[1]);
    address = address.slice(0, postal.index);
  }
  const stateSuffix = /([,\s]+)(TX|Texas)\.?$/i.exec(address);
  let hasState = false;
  if (stateSuffix) {
    const streetAndCity = address.slice(0, stateSuffix.index);
    hasState = stateSuffix[1].includes(',') || citySuffix.test(streetAndCity) ||
      (Boolean(embeddedZip) && stateSuffix[2].toUpperCase() === 'TX');
    if (hasState) address = streetAndCity;
  }
  const city = citySuffix.exec(address);
  if (city && (hasState || embeddedZip || city[1].includes(','))) {
    const street = address.slice(0, city.index).trimEnd();
    if (street && !streetNumberOnly.test(street) && !unitMarker.test(street)) address = street;
  }
  return {
    address: address.trim(),
    zip: explicitZip || embeddedZip,
    conflict: Boolean(explicitZip && embeddedZip && explicitZip !== embeddedZip),
  };
}
