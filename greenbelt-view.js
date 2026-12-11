import { amount, button, download, element, link } from './ui.js?v=2';
import { greenbeltResults, greenbeltCSV, percent, miles, loadPlaces, surroundingLots, recordUrl, lotRules, houseRules } from './greenbelt.js';
import { modelAnnualSavings } from './annual-plan.js';
import { greenbeltMap } from './greenbelt-map.js';

const number = n=>n==null?'—':n.toLocaleString('en-US');
const text = (s,cls='')=>element('p',s,cls);
const label = (p,places)=>places.get(p.id)?.address || 'TCAD '+p.id;
const counts = (n,one,plural=one+'s')=>number(n)+' '+(n===1?one:plural);

function menu(name,choices,value) {
  const node = element('select');
  node.setAttribute('aria-label',name);
  for (const [key,caption] of choices) node.append(new Option(caption,key));
  node.value=String(value);
  return node;
}

function comparePanel(dataset,items,selected,choose) {
  const {home,places} = dataset;
  const idx = items.indexOf(selected);
  const wrap = element('div','','gb-facts');
  const nav = element('div','','gb-nav no-print');
  const select = menu('Choose a greenbelt property',
    items.map(p=>[p.id,label(p,places)+' · '+miles(p.distance)+' · '+percent(p.factor)]),selected.id);
  select.onchange = ()=>choose(items[select.selectedIndex]);
  const next = step=>choose(items[(idx+step+items.length)%items.length]);
  const prevBtn = button('‹',()=>next(-1),'gb-step');
  const nextBtn = button('›',()=>next(1),'gb-step');
  prevBtn.setAttribute('aria-label','Previous greenbelt property');
  nextBtn.setAttribute('aria-label','Next greenbelt property');
  prevBtn.disabled=nextBtn.disabled=items.length===1;
  nav.append(element('span',(idx+1)+' of '+items.length+' · '+miles(selected.distance)+' away'),prevBtn,nextBtn);
  const place = places.get(selected.id);
  const table = element('table');
  const head = table.createTHead().insertRow();
  for (const title of ['','Your home','Match']) head.append(element('th',title));
  const body = table.createTBody();
  for (const [name,render] of [
    ['Premium',p=>percent(p.factor)],['Land value',p=>amount(p.land)],
    ['Base estimate¹',p=>amount(Math.round(p.base))],['Lot sq ft',p=>number(p.lot)],
    ['Living sq ft',p=>number(p.area)],['Built',p=>p.built || '—'],
    ['Building class',p=>p.grade || '—'],['Neighborhood',p=>p.hood]
  ]) {
    const row = body.insertRow();
    const key = element('th',name);
    key.scope = 'row';
    row.append(key,element('td',render(home)),element('td',render(selected)));
  }
  const gap = selected.land-home.land;
  const caption = gap===0 ? 'Both sites have the same land value.' :
    'This lot’s land value is '+amount(Math.abs(gap))+(gap>0?' higher':' lower')+' than yours.';
  wrap.append(nav,select,element('strong',label(selected,places)+' · '+miles(selected.distance),'print-only'),
    text(place?.subdivision || 'Subdivision '+selected.sub,'gb-sub'),table,text(caption,'gb-gap'),
    link('TCAD property '+selected.id+' ↗',recordUrl(selected.id)));
  return wrap;
}

function printComparisons(dataset,matches) {
  const box=element('div','','gb-print print-only');
  const list=element('table');
  const head=list.createTHead().insertRow();
  for (const value of ['Closest by premium','Property ID','Miles','Premium','Land','Lot sq ft']) head.append(element('th',value));
  const body=list.createTBody();
  const seen=new Set();
  for (const p of matches) {
    if (seen.has(p.factor)) continue;
    seen.add(p.factor);
    const tr=body.insertRow();
    for (const v of [label(p,dataset.places),p.id,p.distance.toFixed(2),percent(p.factor),amount(p.land),number(p.lot)]) tr.append(element('td',v));
    if (seen.size===5) break;
  }
  box.append(list);
  return box;
}

function illustration(state,rates,home,p) {
  const difference=home.land-Math.round(home.base*p.factor);
  const box=element('div','','gb-example');
  box.append(element('strong','What if your premium were '+percent(p.factor)+'? '),
    document.createTextNode('At the same base, your 2026 land value would be about '+amount(home.land-difference)+', down '+amount(difference)+'.'));
  const plan=modelAnnualSavings({parcel:state.parcel,inputs:state.inputs,roll:state.caseEvidence.rows[0],
    reduction:difference,ceilingApplies:state.savings.ceilingApplies,rates});
  if (plan.available && !plan.fromNotice && !state.savings.units?.some(u=>u.baselineTaxable)) {
    box.append(document.createTextNode(' If that change reduces market value dollar for dollar, the '+state.year+
      ' model estimates '+amount(plan.savings)+' in tax savings using 2026 rates. Actual savings could be $0.'));
  }
  return box;
}

export function greenbeltSection(state,rates) {
  const section = element('section','','gb-review');
  const dataset = state.greenbelts;
  section.append(text('Travis County · December 2026','eyebrow'));
  if (!dataset) {
    section.append(text(state.loadingGreenbelts?'Checking lower greenbelt premiums across Travis County…':
      'The greenbelt comparison could not be verified. Refresh records to try again.'));
    return section;
  }
  const {home,places,neighbors,lowerNeighbors} = dataset;
  const modes = [['lots','Similar lots']];
  if (home.area) modes.unshift(['homes','Similar homes & lots'],['grade','Also match building class']);
  const mode = menu('Greenbelt comparison type',modes,dataset.mode);
  const range = menu('Search radius',[['Infinity','Travis County'],['5','Within 5 miles'],['10','Within 10 miles'],['25','Within 25 miles']],Infinity);
  const title = element('h2','Where greenbelt premiums are lower');
  const summary = text('','gb-summary');
  summary.setAttribute('aria-live','polite');
  const tools = element('div','','gb-tools no-print');
  tools.append(mode,range);
  const tiers = element('div','','gb-tiers no-print');
  const content = element('div','','gb-content');
  const note = text('','geo-note');
  const actions = element('div','','gb-actions no-print');
  const sources = element('div','','gb-sources');
  sources.append(link('TCAD appraisal exports ↗','https://traviscad.org/publicinformation/'),
    link('County parcels ↗','https://gis.traviscountytx.gov/server1/rest/services/Boundaries_and_Jurisdictions/TCAD/MapServer/0'),
    link('U.S. Census Bureau · 2025 TIGER/Line ↗','https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html'));
  section.append(title,summary,tools,tiers,content,note,actions,sources);
  let rate=null, detail=null, selected, matches, surroundings=[];
  const contextCache = new Map();
  const requested = new Set(places.keys());
  function fillPlaces(items) {
    const missing = items.filter(p=>!requested.has(p.id)).slice(0,40);
    if (!missing.length) return;
    for (const p of missing) requested.add(p.id);
    loadPlaces(dataset,missing).then(()=>{
      if (section.isConnected && missing.some(p=>places.has(p.id))) display();
    });
  }
  function display(focus) {
    if (!matches.length) {
      const empty = text('No lower premiums meet these filters. Try similar lots or a wider radius.','gb-empty');
      content.replaceChildren(empty);
      return;
    }
    const items = detail || matches;
    const block = element('div','','gb-pair');
    const figure = element('div','','gb-figure');
    const choose = (p,focus)=>{
      selected=p;
      display(focus);
      if (!requested.has(p.id)) fillPlaces(items.slice(items.indexOf(p)));
    };
    function inspect(group) {
      if (!detail) {
        detail=group;
        fillPlaces(group);
        surroundings=[];
        const key = group.map(p=>p.id).join(',');
        if (!contextCache.has(key)) contextCache.set(key,surroundingLots(group));
        contextCache.get(key).then(rings=>{
          if (!section.isConnected || detail!==group) return;
          surroundings=rings;
          const svg=content.querySelector('.gb-map');
          if (svg && rings.length) svg.replaceWith(greenbeltMap(dataset,group,selected,true,inspect,rings));
        });
      }
      choose(group.includes(selected)?selected:group[0],'.gb-fit');
    }
    const chart = greenbeltMap(dataset,items,selected,Boolean(detail),inspect,surroundings);
    const key = element('div','','gb-map-key no-print');
    const reset = button('← All matches',()=>{detail=null;display('.gb-fit');},'gb-fit');
    const zoom = button('View lots',()=>{
      const nearby=matches.filter(p=>Math.hypot((p.lon-selected.lon)*60,(p.lat-selected.lat)*69)<.5);
      inspect(nearby);
    },'gb-fit');
    key.append(detail?reset:zoom,element('span',detail?counts(items.length,'lot')+' in this group':
      'Premium · lot count. Select a group to zoom.'));
    figure.append(chart,key);
    const facts = comparePanel(dataset,items,selected,p=>choose(p,
      document.activeElement?.classList.contains('gb-step')?
      '.gb-step[aria-label="'+document.activeElement.getAttribute('aria-label')+'"]':'.gb-facts select'));
    block.append(figure,facts);
    content.replaceChildren(block,illustration(state,rates,home,selected),printComparisons(dataset,matches));
    if (focus) content.querySelector(focus)?.focus({preventScroll:true});
  }
  function update(){
    const result=greenbeltResults(dataset,mode.value,Number(range.value),rate);
    const {count,lower,equal,higher} = result;
    matches=result.matches;
    detail=null;
    selected=matches[0];
    const local = neighbors ? ' In your appraisal neighborhood, '+(lowerNeighbors||'none')+' of the '+neighbors+' other greenbelt lots we checked had a lower premium.' : '';
    summary.textContent = 'Your premium is '+percent(home.factor)+'. Among '+counts(count,mode.value==='lots'?'similar lot':'similar home')+
      ', '+lower.length+' had a lower rate, '+equal+' matched yours and '+higher+' had a higher rate.'+local;
    const buckets=new Map();
    for (const p of lower) buckets.set(p.factor,(buckets.get(p.factor)||0)+1);
    tiers.replaceChildren();
    for (const [factor,n] of [[null,lower.length],...[...buckets].sort(([a],[b])=>a-b)]) {
      const btn=button((factor===null?'All lower':percent(factor))+' · '+n,()=>{
        rate=factor; update();
        tiers.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
      },'gb-filter');
      btn.setAttribute('aria-pressed',String(rate===factor));
      tiers.append(btn);
    }
    const house = mode.value==='lots'?'':' '+houseRules+(mode.value==='grade'?' Same building class.':'');
    note.textContent = '¹ Base estimate = land value divided by the TCAD multiplier. '+lotRules+house+
      ' LoPro screened '+number(dataset.total)+' single Greenbelt adjustments. Locations are approximate. Compare access, views and neighborhood differences before using a match.';
    actions.replaceChildren();
    if (matches.length) actions.append(button('Download '+counts(matches.length,'match','matches')+' (CSV)',()=>{
      const body = greenbeltCSV(dataset,matches);
      download(new Blob([body],{type:'text/csv;charset=utf-8'}),'LoPro-greenbelt-2026.csv');
    },'text-button'));
    display();
    fillPlaces(matches);
  }
  mode.onchange=range.onchange=()=>{rate=null;update();};
  update();
  return section;
}
