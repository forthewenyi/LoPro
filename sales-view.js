import { amount, button, download, element, link } from './ui.js?v=2';
import { recentDeeds } from './geography.js?v=2';
import { filterSales, parseSales } from './sale-comps.js';
import { normalizedAddress, addressAlternatives } from './parcel.js?v=6';
import { parseAddressInput } from './address-input.js';

const guide = 'https://traviscad.org/wp-content/uploads/Review-TCADs-Evidence.pdf';
const displayDate = iso => new Date(iso+'T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const propertyURL = 'https://travis.prodigycad.com/property-detail/';

// A nearby transfer is a research lead. Keep it out of all sale calculations.
export function transferLeads(map,year,asOf) {
  const leads = recentDeeds(map,year,asOf);
  const hasSamePark = p=>map.home.parkIds.some(id=>p.parkIds.includes(id));
  return leads.map(p=>({...p,samePark:hasSamePark(p)}))
    .sort((a,b)=>Number(b.samePark)-Number(a.samePark));
}

function leadPanel(map,year) {
  const panel = element('div','','transfer-leads');
  if (!map) {
    panel.append(element('p','Subdivision deed records could not be checked. You can still compare documented sales below.'));
    return panel;
  }
  const leads = transferLeads(map,year);
  const title = leads.length ? leads.length+' recent subdivision '+(leads.length===1?'deed':'deeds')+' to check' :
    'No qualifying deed dates returned';
  panel.append(element('h3',title),element('p','County records list the latest deed on each single-family parcel. We check January '+(year-1)+
    ' through June '+year+' as records become available. Transfers may not be sales. Prices are unavailable here.','muted'));
  const list = element('ul');
  const show = rows=>{
    for (const p of rows) {
      const li = element('li');
      const address = link(p.address+' ↗',propertyURL+p.id);
      const left = element('div');
      left.append(address);
      if (p.samePark) left.append(element('span','Same park edge','tag'));
      left.append(element('small',displayDate(p.date)+' · '+p.distance.toLocaleString('en-US')+' ft away'));
      li.append(left,element('small',p.deed ? 'Deed '+p.deed : 'ID '+p.id));
      list.append(li);
    }
  };
  show(leads.slice(0,5));
  panel.append(list);
  if (leads.length>5) {
    const more = button('Show all '+leads.length+' deeds',()=>{show(leads.slice(5)); more.remove();},'text-button no-print');
    panel.append(more);
  }
  if (leads.length) panel.append(link('Check records at the Travis County Clerk ↗','https://travis.tx.publicsearch.us/'));
  return panel;
}

function saleList(sales) {
  const list = element('ul','','sale-list');
  for (const sale of sales) {
    const li = element('li');
    li.append(element('strong',sale.address),element('strong',amount(sale.price)+(sale.lower?' · Lower':'')),
      element('small',[displayDate(sale.date),sale.area.toLocaleString('en-US')+' sq ft', 'Built '+sale.yearBuilt,
        sale.distanceMiles==null?'Distance unknown':sale.distanceMiles.toFixed(2)+' mi', ...(sale.samePark?['Same park edge']:[]), sale.source].join(' · ')));
    list.append(li);
  }
  return list;
}

function renderSales(target,data,subject) {
  const {matches,unlocated,lower} = filterSales(data.sales,subject);
  target.replaceChildren(element('h3',matches.length ? lower.length+' of '+matches.length+' nearby homes sold below '+amount(subject.market) :
    'No sales matched all filters with a known distance'),
    element('p',data.sales.length+' records read · '+data.skipped+' duplicate, incomplete or invalid rows skipped. Check the original documents and sale terms before relying on a match.','muted'));
  if (matches.length) {
    const list = saleList(matches);
    const toggle = element('label');
    const box = element('input');
    box.type = 'checkbox';
    toggle.append(box,document.createTextNode(' Show lower prices only'));
    box.addEventListener('change',()=>list.replaceChildren(...saleList(box.checked?lower:matches).children));
    target.append(toggle,list);
  }
  if (unlocated.length) {
    const review = element('details');
    review.append(element('summary',unlocated.length+' more need distance verification'),saleList(unlocated));
    target.append(review);
  }
}

// A CSV lacking coordinates can be matched against the already downloaded
// subdivision without sending a file, address or sale amount to any service.
export function locateSales(sales,map) {
  if (!map) return sales;
  const key = a=>addressAlternatives(normalizedAddress(parseAddressInput(a).address)).sort()[0];
  const byAddress = new Map();
  for (const lot of map.lots.values()) {
    if (!lot.residential || !lot.address) continue;
    const street = key(lot.address);
    byAddress.set(street,byAddress.has(street)?null:lot);
  }
  return sales.map(s=>{
    if (s.lat!=null || s.lon!=null) return s;
    const {address,zip} = parseAddressInput(s.address);
    const lot = byAddress.get(key(address));
    // GIS sometimes omits city names. Do not discard a conflicting ZIP or
    // match a city-qualified address without a ZIP on street name alone.
    if (!lot || (zip ? zip !== lot.zip : address !== s.address.trim())) return s;
    return {...s,lat:lot.lat,lon:lot.lon,samePark:map.home.parkIds.some(id=>lot.parkIds.includes(id))};
  });
}

function searchForm(state) {
  const panel = element('details','','sale-import no-print');
  panel.append(element('summary','Search a closed-sales CSV'));
  const verified = state.datedEvidence?.status==='verified';
  const subject = verified && state.datedEvidence.subject;
  const market = state.inputs.noticeMarket ?? subject?.market;
  if (!subject || !(market>0)) {
    panel.append(element('p','A dated home profile and positive market value are required for this search.'));
    return panel;
  }
  const sourceYear = state.inputs.noticeMarket!=null ? state.year+' notice' : state.datedEvidence.year+' roll';
  const map = state.geography;
  const benchmark = {year:state.year,market,address:state.parcel.address,area:subject.area,yearBuilt:subject.yearBuilt,
    lat:map?.home.lat,lon:map?.home.lon};
  panel.append(element('p','Compare actual closing prices to '+amount(market)+' from your '+sourceYear+
    '. LoPro checks within one mile, 15% of living area, ten years of construction and six months either side of January 1, '+
    state.year+'. These are search filters, not legal requirements.'),
    element('p','Use only records you may use in this case. This tool reads the CSV locally and excludes it from saved drafts, packets and uploads. Check any address matches against your source.','muted'));
  const form = element('form','','sales-form');
  const citation = element('label','Source if missing in CSV');
  const source = element('input');
  source.maxLength = 180;
  source.placeholder = 'e.g. Authorized sales report';
  citation.append(source);
  const upload = element('label','Closed-sales CSV, up to 5 MB');
  const input = element('input');
  input.type = 'file';
  input.accept = '.csv,text/csv';
  input.required = true;
  upload.append(input);
  const widen = element('label','','check-field');
  const extended = element('input');
  extended.type = 'checkbox';
  widen.append(extended,document.createTextNode(' Include earlier sales back to January 1, '+(state.year-1)));
  const submit = element('button','Compare sales','button');
  const template = button('Download blank CSV',()=>{
    download(new Blob(['Address,CloseDate,ClosePrice,LivingArea,YearBuilt,Latitude,Longitude,Source,Status\r\n'],{type:'text/csv'}),'LoPro-sales.csv');
  },'text-button');
  const output = element('div','','sale-results');
  output.setAttribute('aria-live','polite');
  let version = 0;
  form.addEventListener('input',()=>{ ++version; output.replaceChildren(); });
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const file = input.files[0];
    if (!file || file.size>5000000) {output.textContent = 'Choose a CSV up to 5 MB.';return;}
    const ticket = ++version;
    try {
      const text = await file.text();
      if (ticket!==version) return;
      const data = parseSales(text,{source:source.value});
      data.sales = locateSales(data.sales,map);
      renderSales(output,data,{...benchmark,includeEarlier:extended.checked});
      output.append(button('Clear sales',()=>{form.reset();output.replaceChildren();},'text-button'));
    } catch (error) { if (ticket===version) output.textContent = error.message; }
  });
  form.append(citation,upload,widen,submit,template);
  panel.append(element('p','Include Address, CloseDate, ClosePrice, LivingArea and YearBuilt. Use a ZIP for full addresses. Include coordinates for homes outside the mapped subdivision. If you include Status, use Closed or Sold.','geo-note'),form,output);
  return panel;
}

export function salesPanel(state) {
  const panel = element('section','','sales-panel');
  panel.append(element('p','Market evidence','eyebrow'),element('h2','Which homes sold for less?'),
    element('p','The public roll has appraisals, not verified closing prices. After filing, request the sales and adjustments TCAD used. Compare them here or use an authorized sales report.'),
    link('How to get TCAD’s evidence ↗',guide),leadPanel(state.geography,state.year),searchForm(state));
  return panel;
}
