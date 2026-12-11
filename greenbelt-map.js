import {percent} from './greenbelt.js';

const W=540, H=400;
const towns = [
  [-97.743,30.267,'Austin'],[-97.573,30.341,'Manor'],[-97.62,30.44,'Pflugerville'],
  [-97.97,30.37,'Lakeway'],[-97.82,30.51,'Cedar Park'],[-97.68,30.51,'Round Rock'],
  [-97.99,30.46,'Lago Vista'],[-97.71,30.165,'South Austin']
];
const tone = factor => factor<=1.05?'amber':factor<=1.10?'teal':'plum';
function svg(type,attrs={},text='') {
  const el = document.createElementNS('http://www.w3.org/2000/svg',type);
  for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
  if (text) el.textContent = text;
  return el;
}

// Equidistant local equirectangular view in miles. Always include the
// subject on the overview. A detail view fits just the chosen cluster.
function frame(points,detail) {
  const xs = points.map(p=>p[0]), ys = points.map(p=>p[1]);
  const west = Math.min(...xs), east = Math.max(...xs), south = Math.min(...ys), north = Math.max(...ys);
  const lat=(north+south)/2, lon=(east+west)/2;
  const xMiles = 69.1*Math.cos(lat*Math.PI/180);
  const scale = Math.min((W-116)/Math.max(.045,(east-west)*xMiles),
    (H-126)/Math.max(.045,(north-south)*69.1),detail?6000:130);
  function project([x,y]) {
    return [+(W/2+(x-lon)*xMiles*scale).toFixed(2),+(H/2-(y-lat)*69.1*scale).toFixed(2)];
  }
  function path(lines,closed) {
    return lines.map(line=>'M'+line.map(project).join('L')+(closed?'Z':'')).join('');
  }
  return {scale,project,path};
}

function target(node,label,onClick) {
  node.setAttribute('role','button');
  node.setAttribute('aria-label',label);
  node.setAttribute('tabindex','0');
  node.append(svg('title',{},label));
  node.addEventListener('click',onClick);
  node.addEventListener('keydown',e=>{
    if (e.key==='Enter'||e.key===' ') { e.preventDefault(); onClick(); }
  });
}

// Reduce overlapping markers without throwing away any IDs. The exact
// locations stay visible as points, with leaders to offset callouts.
function cluster(points,project) {
  const groups = [];
  for (const p of points) {
    const [x,y] = project([p.lon,p.lat]);
    const neighbor = groups.find(c=>Math.hypot(x-c.x,y-c.y)<21);
    if (neighbor) neighbor.items.push(p);
    else groups.push({x,y,items:[p]});
  }
  return groups;
}
function scaleBar(root,scale) {
  const feet = scale>100;
  const units = feet?scale/5280:scale;
  const distance = [10,25,50,100,200,500,1000,2000,5000].filter(v=>v*units<94).at(-1) ||
    [0.1,.25,.5,1,2,5].filter(v=>v*units<94).at(-1);
  if (!distance) return;
  root.append(svg('rect',{x:10,y:H-49,width:Math.max(72,distance*units+18),height:39,rx:6,fill:'#fffefa',opacity:.95}),
    svg('text',{x:19,y:H-30,class:'gb-scale'},distance+(feet?' ft':' mi')),
    svg('path',{d:'M19 '+(H-25)+'v6h'+(distance*units)+'v-6',fill:'none',stroke:'#243f36','stroke-width':2}));
}

export function greenbeltMap(dataset,points,selected,detail,inspect,surroundings) {
  const {home,context,places} = dataset;
  const coords = points.map(p=>[p.lon,p.lat]);
  if (!detail) coords.push([home.lon,home.lat]);
  else for (const p of points) for (const ring of places.get(p.id)?.rings || []) coords.push(...ring);
  const {scale,project,path} = frame(coords,detail);
  const root = svg('svg',{viewBox:'0 0 '+W+' '+H,class:'gb-map',role:'group',
    'aria-label':detail?'Selected group of greenbelt lots':'Greenbelt comparisons in Travis County, north up'});
  const groups = detail ? points.map(p=>{const [x,y]=project([p.lon,p.lat]);return {x,y,items:[p]};}) :
    cluster(points,project);
  if (detail && surroundings?.length) root.append(svg('path',{d:path(surroundings,true),class:'gb-around','fill-rule':'evenodd'}));
  if (context && !detail) {
    for (const name of ['boundary','water','roads']) {
      root.append(svg('path',{d:path(context[name],name!=='roads'),class:'gb-'+name,'fill-rule':'evenodd'}));
    }
  }
  const occupied = [[60,H-26,60,26],[W-24,29,23,25]];
  const fits = (x,y,w,h)=>x>w && x<W-w && y>h && y<H-h &&
    occupied.every(([a,b,c,d])=>Math.abs(x-a)>w+c || Math.abs(y-b)>h+d);
  const remember = (x,y,w,h)=>occupied.push([x,y,w,h]);
  function badge(x,y,text,kind,highlight,items) {
    const w = Math.max(24,Math.round(text.length*4.5)+10), h=15;
    let u=x,v=y-26,placed=false;
    for (let r=26;r<=142&&!placed;r+=18) {
      for (const a of [-90,90,0,180,-45,45,135,225]) {
        const X=x+Math.cos(a*Math.PI/180)*(w+r-12), Y=y+Math.sin(a*Math.PI/180)*r;
        if (!fits(X,Y,w+2,h+2)) continue;
        u=X; v=Y; placed=true; break;
      }
    }
    // Dense clusters can always be reached using the comparison menu.
    if (!placed) return;
    remember(u,v,w+3,h+3);
    const tag = svg('g',{class:'gb-badge '+kind+(highlight?' selected':'')});
    tag.append(svg('line',{x1:x,y1:y,x2:u,y2:v,stroke:'currentColor','stroke-width':1.8}),
      svg('circle',{cx:x,cy:y,r:5.5,fill:'currentColor',stroke:'white','stroke-width':2}),
      svg('rect',{x:u-w,y:v-h,width:2*w,height:2*h,rx:9,fill:'currentColor'}),
      svg('text',{x:u,y:v+5.4,'text-anchor':'middle'},text));
    if (items) {
      const label = items.length===1?'Inspect parcel '+items[0].id:
        'Inspect '+items.length+' nearby lots at '+[...new Set(items.map(p=>percent(p.factor)))].join(', ');
      target(tag,label,()=>inspect(items));
    }
    root.append(tag);
  }
  for (const p of points) {
    const [x,y] = project([p.lon,p.lat]);
    const mark=svg('g',{class:'gb-dot '+tone(p.factor)+(selected.id===p.id?' selected':'')});
    if (detail && places.get(p.id)) {
      mark.append(svg('path',{d:path(places.get(p.id).rings,true),'fill-rule':'evenodd',class:'gb-shape'}));
    }
    mark.append(svg('circle',{cx:x,cy:y,r:detail?7:4,fill:'currentColor',stroke:'#fffefa','stroke-width':1.5}));
    if (detail) {
      target(mark,'Select '+(places.get(p.id)?.address || p.id),()=>inspect([p]));
      remember(x,y,7,7);
    }
    root.append(mark);
  }
  if (!detail) {
    const [x,y] = project([home.lon,home.lat]);
    badge(x,y,'You · '+percent(home.factor),'own',false);
    groups.sort((a,b)=>Number(b.items.includes(selected))-Number(a.items.includes(selected)));
    for (const {x,y,items} of groups) {
      const uniform=items.every(p=>p.factor===items[0].factor);
      const caption=uniform ? percent(items[0].factor)+' · '+items.length : items.length+' lots';
      badge(x,y,caption,uniform?tone(items[0].factor):'mixed',items.includes(selected),items);
    }
    if (context) for (const [lon,lat,name] of [...towns,...context.labels]) {
      const [x,y]=project([lon,lat]);
      const road=/\d/.test(name), w=road?name.length*3.8+6:name.length*4.4;
      if (!fits(x,y,w,12)) continue;
      remember(x,y,w+2,12);
      if (road) root.append(svg('rect',{x:x-w,y:y-10,width:2*w,height:20,rx:4,class:'gb-shield'}));
      root.append(svg('text',{x,y:y+5,class:road?'gb-road-label':'gb-town','text-anchor':'middle'},name));
    }
  } else {
    const [x,y] = project([selected.lon,selected.lat]);
    badge(x,y,places.get(selected.id)?.address?.split(' ')[0] || selected.id,tone(selected.factor),true);
  }
  scaleBar(root,scale);
  root.append(svg('text',{x:W-24,y:25,'text-anchor':'middle',class:'gb-scale'},'N'),
    svg('path',{d:'M516 29l-7 22 7-6 7 6z',fill:'#243f36'}));
  return root;
}
