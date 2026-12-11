import { amount, element, link } from './ui.js?v=2';
import { locationFinding } from './geography.js?v=2';

const countyLayer = 'https://gis.traviscountytx.gov/server1/rest/services/Boundaries_and_Jurisdictions/TCAD/MapServer/0';
const sourcePage = 'https://traviscad.org/publicinformation/';
const parcelPage = 'https://travis.prodigycad.com/property-detail/';
const format = number => number.toLocaleString('en-US');
const kind = (p,home) => p.id === home.id ? 'subject' : p.land < home.land ? 'lower' : p.land > home.land ? 'higher' : 'equal';

function vector(name, attributes, label='') {
  const shape = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k,v] of Object.entries(attributes)) shape.setAttribute(k,String(v));
  if (label) shape.textContent = label;
  return shape;
}

function mapProjection(lots,subject) {
  // North up. Keep the same scale in both directions at the subject latitude.
  const cos = Math.cos(subject.lat*Math.PI/180);
  const xy = ([lon,lat])=>[(lon-subject.lon)*cos*364813,(subject.lat-lat)*364813];
  const points = lots.flatMap(l=>l.rings[0].map(xy));
  const xs = points.map(p=>p[0]), ys = points.map(p=>p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const scale = Math.min(458/Math.max(1,x1-x0),325/Math.max(1,y1-y0));
  const project = pos=>{
    const [x,y] = xy(pos);
    return [+(260+(x-(x1+x0)/2)*scale).toFixed(2),+(200+(y-(y1+y0)/2)*scale).toFixed(2)];
  };
  return {scale,project};
}

function drawMap(geography,pattern,onSelect) {
  const home = pattern.subject;
  const lots = [...pattern.matches,home];
  const {scale,project} = mapProjection(lots,home);
  const svg = vector('svg',{viewBox:'0 0 520 400',class:'parcel-map',role:'img',
    'aria-label':'Travis County parcel outlines. Use the comparison menu for individual values.'});
  const lotPath = lot=>lot.rings.map(ring=>'M'+ring.map(p=>project(p).join(',')).join('L')+'Z').join('');
  const visible = new Set(lots.map(p=>p.id));
  for (const other of geography.lots.values()) {
    if (!visible.has(other.id)) svg.append(vector('path',{d:lotPath(other),class:other.park?'park':'context'}));
  }
  const paths = new Map();
  for (const lot of lots) {
    const path = vector('path',{d:lotPath(lot),class:kind(lot,home),'data-lot':lot.id});
    path.append(vector('title',{},lot.address+' · Land '+amount(lot.land)));
    if (lot !== home) path.addEventListener('click',()=>onSelect(lot.id));
    paths.set(lot.id,path);
    svg.append(path);
  }
  const [x,y] = project([home.lon,home.lat]);
  const dx = x > 430 ? -33 : 33;
  svg.append(vector('path',{d:'M'+x+' '+y+'l'+dx+' -22',class:'callout'}),
    vector('circle',{cx:x,cy:y,r:5,class:'home-dot'}),
    vector('rect',{x:x+dx-24,y:y-41,width:48,height:23,rx:5,class:'home-tag'}),
    vector('text',{x:x+dx,y:y-24,class:'home-label'},'You'));
  svg.append(vector('text',{x:493,y:25,class:'compass'},'N'),
    vector('path',{d:'M493 29l-7 21 7-5 7 5z',class:'compass'}));
  const length = [10,25,50,100,200,500,1000,2000,5000].filter(n=>n*scale<=90).at(-1);
  if (length) {
    svg.append(vector('rect',{x:10,y:355,width:Math.max(64,length*scale+16),height:36,rx:5,fill:'#fffefb'}),
      vector('path',{d:'M18 376v6h'+(length*scale)+'v-6',class:'callout'}),
      vector('text',{x:18,y:372,class:'scale'},format(length)+' ft'));
  }
  const outline = vector('path',{class:'selected-outline'});
  svg.append(outline);
  return {svg,highlight:id=>outline.setAttribute('d',paths.get(id).getAttribute('d'))};
}

function comparePanel(map, pattern, dated, adjustment) {
  const home = pattern.subject;
  const block = element('div','','geo-pair');
  const figure = element('div','','geo-figure');
  const legend = element('div','','geo-legend');
  for (const [key,text] of [['subject','Your lot'],['lower','Lower'],['equal','Same'],['higher','Higher'],['park','Park']]) {
    if (key === 'park' ? ![...map.lots.values()].some(l=>l.park) :
        key !== 'subject' && !pattern.matches.some(p=>kind(p,home)===key)) continue;
    legend.append(element('span',text,key));
  }
  const info = element('div','','geo-info');
  const select = element('select');
  const label = element('label','Compare your lot with');
  label.append(select);
  const choices = [...pattern.matches].sort((a,b)=>a.distance-b.distance);
  for (const p of choices) select.append(new Option((p.address || 'ID '+p.id)+' · '+format(p.distance)+' ft',p.id));
  const difference = element('div','','geo-difference');
  difference.setAttribute('aria-live','polite');
  const {svg,highlight} = drawMap(map,pattern,choose);
  function choose(id) {
    const p = choices.find(item=>item.id===id);
    if (!p) return;
    select.value = id;
    highlight(id);
    const table = element('table');
    const header = table.createTHead().insertRow();
    for (const name of ['','Your lot','Match']) header.append(element('th',name));
    const body = table.createTBody();
    const add = (name,left,right)=>{
      const row = body.insertRow();
      const th = element('th',name);
      th.scope = 'row';
      row.append(th,element('td',left),element('td',right));
    };
    add('Land',amount(home.land),amount(p.land));
    const other = adjustment?.peers.get(p.id);
    if (other && other.name === adjustment.name) add(other.name,adjustment.factor.toFixed(2)+'×',other.factor.toFixed(2)+'×');
    add('Whole property¹',amount(home.market),amount(p.market));
    if (pattern.parkId) add('Borders park²','Yes',p.parkIds.includes(pattern.parkId)?'Yes':'No edge found');
    const diff = home.land-p.land;
    const sentence = diff === 0 ? 'Both lots have the same land value.' :
      'Your land is valued '+amount(Math.abs(diff))+(diff>0?' more.':' less.');
    difference.replaceChildren(element('strong',sentence),table,
      link('TCAD property '+p.id+' ↗',parcelPage+p.id));
  }
  select.addEventListener('change',()=>choose(select.value));
  // Prefer a building match inside this exact-lot group, then the closest lot.
  const similar = dated?.comparables?.find(c=>choices.some(item=>item.id===c.id));
  choose(similar?.id || choices[0].id);
  figure.append(svg,legend);
  info.append(label,difference,element('p','¹ '+pattern.year+' county market value, not a sale price.'+
    (pattern.parkId?' ² Shared edge with park parcel '+pattern.parkId+'.':'')+
    ' Distances are approximate, measured between parcel centers.','geo-note'));
  if (adjustment) info.append(link('TCAD special export · December 2026 ↗',sourcePage));
  block.append(figure,info);
  return block;
}

export function showLocation(target,state) {
  const {geography:map,pattern,adjustment,flood} = state;
  target.replaceChildren();
  if (state.mode !== 'live') return;
  if (state.mapping && !map) {
    target.append(element('p','Checking subdivision boundaries and deed dates…','muted'));
    return;
  }
  const panel = element('section','','land-review');
  if (pattern) {
    panel.append(element('p',pattern.year+' land values · '+format(pattern.lotSqFt)+' sq ft lots','eyebrow'),
      element('h2',pattern.distinctGroups ? 'Land values split along a park boundary' : 'How your lot compares'));
    if (adjustment) panel.append(element('p',adjustment.description,'adjustment-line'));
    const finding = locationFinding(pattern,adjustment);
    if (finding) panel.append(element('p',finding));
    panel.append(comparePanel(map,pattern,state.datedEvidence,adjustment));
    panel.append(element('p','Select a colored lot to compare it. A shared boundary does not prove access, views or added value. Current county boundaries may differ from the appraisal year.','geo-note'));
  } else {
    panel.append(element('h2','Location checks'));
    if (adjustment) panel.append(element('p',adjustment.description),link('TCAD special export · December 2026 ↗',sourcePage));
    panel.append(element('p',map ? 'A full set of matching lot boundaries was unavailable for this property.' :
      'The subdivision map is unavailable or too large for this check. Confirm site details with the county.'));
  }
  panel.append(link('Travis County parcel layer ↗',countyLayer));
  const check = element('div','','flood-check');
  check.append(element('h3','Floodplain check'),element('p',flood?.summary || (state.checkingFlood ?
    'Checking Austin’s current floodplain maps…' : 'Map coverage is unconfirmed. Check the official map before drawing a conclusion.')),
    link('Austin FloodPro ↗',flood?.url || 'https://maps.austintexas.gov/FloodPro/'));
  panel.append(check);
  target.append(panel);
}
