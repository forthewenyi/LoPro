import { element, link, button, group, amount, disclosure, download } from './ui.js?v=2';
import { defaultYear, calendarFor } from './reminders.js';
import { showPlan, planText } from './plan-view.js?v=3';
import { loadLotPeers } from './lot-peers.js?v=3';
import { loadSubdivision, landPattern, locationFinding } from './geography.js?v=2';
import { loadGreenbelts, greenbeltResults, comparisonText } from './greenbelt.js';
import { greenbeltSection } from './greenbelt-view.js';
import { checkFlood } from './flood.js';
import { showLocation } from './land-map.js';
import { readAdjustment } from './land-adjustment.js?v=2';
import { salesPanel, transferLeads } from './sales-view.js';
import { readCountyRoll } from './county-roll.js';
import * as store from './home-store.js';
import { homeTools, evidenceFiles } from './home-view.js?v=2';
import { searchParcels, findParcelById } from './parcel.js?v=6';
import { parseAddressInput } from './address-input.js';
import { assessReview, estimateTaxSavings } from './review.js';
import { loadSources } from './sources.js';
import { austinRateRows, buildAustinScenario, rateSource } from './austin-rates.js?v=2';
import { loadAustinRates } from './hosted-rates.js';
import { buildProtestTimeline } from './protest-timeline.js?v=2';

const lookup = document.querySelector('#lookup-form');
const panel = document.querySelector('#lookup-panel');
const results = document.querySelector('#results');
const address = document.querySelector('#address');
const year = document.querySelector('#year');
const countySearch = 'https://traviscad.org/propertysearch';
const filingPortal = 'https://traviscad.org/portal';
const protestForm = 'https://comptroller.texas.gov/forms/50-132.pdf';
const countyProtests = 'https://traviscad.org/protests';
const countyExemptions = 'https://traviscad.org/homesteadexemptions';
const evidenceGuide = 'https://comptroller.texas.gov/taxes/property-tax/docs/96-1425.pdf#page=36';
const defaultReviewYear = defaultYear();
const taxOffice = 'https://tax-office.traviscountytx.gov/properties/taxes/account-search';
let generation = 0;
let state;
let hostedDistricts;

// A late response becomes available for the next preset click. Never replace edited rows.
loadAustinRates().then(rows => {
  if (rows) { hostedDistricts = rows; if (state) refreshPlan(); }
}).catch(() => { /* The official 2026 snapshot is bundled with the app. */ });

const acreageNumber = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});
function acreageLabel(parcel) {
  if (!Number.isFinite(parcel.acres) || parcel.acres <= 0) return '';
  const acres = parcel.acres < 0.001 ? '<0.001' : acreageNumber.format(parcel.acres);
  return acres + ' lot acres' + (parcel.acresSource ? ' (' + parcel.acresSource + ')' : '');
}

function numberFrom(form, name) {
  const input = form.elements.namedItem(name);
  return input.value === '' || !Number.isFinite(input.valueAsNumber) ? null : input.valueAsNumber;
}

function dateLabel(date) {
  return new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', year: 'numeric'}).format(date);
}

function markStep(step) {
  panel.hidden = step >= 2;
}

function focusSection(node) {
  node.tabIndex = -1;
  node.focus({preventScroll: true});
  node.scrollIntoView({block: 'start', behavior: 'instant'});
}

function heading(title, detail) {
  const header = element('div', '', 'section-header');
  header.append(element('h2', title));
  if (detail) header.append(element('p', detail, 'muted'));
  return header;
}

function message(title, description, tone = 'status') {
  const block = element('div', '', 'notice');
  block.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  block.append(element('strong', title), element('p', description));
  return block;
}

function reset() {
  generation += 1;
  state = undefined;
  results.replaceChildren();
  results.removeAttribute('aria-busy');
  markStep(1);
  updateSeason();
}

function backToLookup() {
  reset();
  offerSavedHome();
  address.focus();
  panel.scrollIntoView({block: 'start', behavior: 'instant'});
}

function newInput(taxYear, sample = false) {
  return {
    year: taxYear, homestead: sample ? 'confirmed' : 'unknown', ownerOccupies: sample,
    noticeMarket: sample ? 420000 : null, noticeCapped: sample ? 380000 : null,
    requestedValue: sample ? 370000 : null, issue: sample ? 'record' : '',
    evidence: sample ? 'The fictional notice lists 2,200 sq ft. The sample floor plan shows 2,050 sq ft of living area.' : '',
    deadline:'', mailedDate:'', hearingDate:'',
  };
}

const demoHome = {
  id: 'DEMO-1', address: '101 Example Lane', zip: '', subdivision: 'Example Grove',
  subdivisionCode: 'DEMO', acres: 0.18, improvementYear: 2018, marketValue: 420000, appraisedValue: 380000,
};
function draftOf(s) {
  const { inputs, savings, statement, generatedStatement, reduction } = s;
  return { inputs, savings, statement, generatedStatement, reduction };
}

function persist(patch) {
  const current = state;
  if (!current.saved) return;
  const data = patch || {draft:draftOf(current)};
  store.saveYear(current.parcel.id,current.year,data).catch(()=>{
    if (current !== state) return;
    const target = results.querySelector('[data-save-status]') || results;
    const note = message('Could not save changes','Check browser storage and keep a copy of your draft.','error');
    if (target === results) target.prepend(note);
    else target.replaceChildren(note);
  });
}

function savedControls() {
  return homeTools(state,{
    save:async () => {
      const current = state;
      await store.rememberHome(current.parcel);
      const {parcel,year,caseEvidence,datedEvidence} = current;
      await store.saveYear(parcel.id,year,{draft:draftOf(current),caseEvidence,datedEvidence});
      if (current !== state) return;
      current.saved = true;
      current.savedYears = [year];
      renderRecord();
    },
    forget:async () => {
      const current = state;
      await store.forgetHome(current.parcel.id);
      if (state !== current) return;
      address.value = '';
      backToLookup();
    },
    switchYear:year=>startParcel(state.parcel,'live',year,true),
    refresh:()=>refreshRecords(true),
  });
}

function refreshStatus() {
  const target = results.querySelector('[data-freshness]');
  if (!target) return;
  target.textContent = [state.refreshing ? 'Checking for updates…' : '',
    state.warning || '',state.parcelWarning || ''].filter(Boolean).join(' ');
}

async function refreshRecords(checkParcel) {
  const current = state;
  if (current.refreshing) return;
  current.refreshing = true;
  current.mapping = true;
  const mapRequest = loadSubdivision(current.parcel).catch(()=>null);
  const overlay = mapRequest.then(map=>map ? checkFlood(map.home.rings) : null).catch(()=>null);
  current.warning = '';
  current.parcelWarning = '';
  refreshStatus();
  const {parcel,year} = current;
  const request = readCountyRoll(parcel,year).catch(()=>({
    caseEvidence:{status:'unavailable',rows:[]},datedEvidence:{status:'unavailable'},warning:'County lookup failed. Please retry.',
  }));
  if (checkParcel) {
    const matches = await searchParcels(parcel.address,parcel.zip).catch(()=>[]);
    if (state !== current) return;
    const match = matches.find(p => p.id === parcel.id);
    if (match) current.parcel = match;
    else current.parcelWarning = 'Using saved parcel details. Recheck the property ID and districts with TCAD.';
  }
  const data = await request;
  if (state !== current) return;
  const saved = current.caseEvidence.status === 'available' || current.datedEvidence.status === 'verified';
  const prior = current.caseEvidence.status === 'available' ? current.caseEvidence : current.datedEvidence;
  const fresh = data.caseEvidence.status === 'available' ? data.caseEvidence : data.datedEvidence;
  const outdated = prior.year > fresh.year || (prior.year === fresh.year && (prior.asOf || '') > (fresh.asOf || ''));
  const sameEdition = (prior.sourceId || prior.rows?.[0]?.sourceId) === (fresh.sourceId || fresh.rows?.[0]?.sourceId);
  const lostRecords = sameEdition && (
    (current.caseEvidence.status === 'available' && data.caseEvidence.status === 'unavailable') ||
    (current.datedEvidence.status === 'verified' && data.datedEvidence.status === 'unavailable')
  );
  const failed = data.caseEvidence.status === 'unavailable' && data.datedEvidence.status === 'unavailable';
  if (saved && (failed || outdated || lostRecords || (data.warning && prior.year >= fresh.year))) {
    if (current.caseEvidence.status === 'loading') current.caseEvidence = {status:'unavailable',rows:[]};
    if (current.datedEvidence.status === 'loading') current.datedEvidence = {status:'unavailable'};
    current.warning = 'Showing saved records'+(current.checkedAt ? ' from '+dateLabel(new Date(current.checkedAt)) : '')+
      '. A newer roll could not be verified.';
  } else {
    Object.assign(current,data);
    current.lotPeers = [];
    current.checkedAt = new Date().toISOString();
    persist(data);
  }
  current.greenbelts = null;
  current.pattern = current.adjustment = current.geography = current.flood = null;
  updateDatedEvidence();
  const row = landRecord();
  const peersRequest = row ? loadLotPeers(row,current.caseEvidence.peers,mapRequest).catch(()=>[]) : [];
  const [map,peers] = await Promise.all([mapRequest,peersRequest]);
  if (state !== current) return;
  const adjustment = await readAdjustment(row,peers).catch(()=>null);
  if (state !== current) return;
  current.geography = map;
  current.lotPeers = peers;
  current.pattern = landPattern(map,row,peers);
  current.adjustment = adjustment;
  current.loadingGreenbelts = adjustment?.name==='Greenbelt';
  const comparison = current.loadingGreenbelts ? loadGreenbelts(row,adjustment).catch(()=>null) : null;
  current.mapping = false;
  current.checkingFlood = Boolean(map);
  updateDatedEvidence();
  const [flood,greenbelts] = await Promise.all([overlay,comparison]);
  if (state !== current) return;
  current.flood = flood;
  current.greenbelts = greenbelts;
  if (greenbelts) greenbelts.places.set(row.id,{address:current.parcel.address});
  current.refreshing = current.checkingFlood = current.loadingGreenbelts = false;
  const panel = results.querySelector('.gb-review');
  if (panel) {
    panel.replaceWith(greenbeltSection(current,hostedDistricts));
    const report = results.querySelector('[data-property-report]');
    if (report) showReport(report);
    const worksheet = results.querySelector('[data-case-worksheet]');
    if (worksheet) displayWorksheet(worksheet);
  }
  if (current.scrollToMap && current.stage==='record') {
    const section = current.scrollToMap==='greenbelt' ? '.gb-review, .land-review' : '.land-review';
    results.querySelector(section)?.scrollIntoView({block:'start',behavior:'instant'});
    current.scrollToMap = false;
  }
  refreshStatus();
  const floodNote = results.querySelector('.flood-check p');
  if (floodNote) floodNote.textContent = current.flood?.summary || 'Map coverage is unconfirmed. Check the official map before drawing a conclusion.';
}

function locationSection() {
  const wrapper = element('div');
  wrapper.dataset.location = '';
  displayLocation(wrapper);
  return wrapper;
}

function displayLocation(wrapper) {
  if (state.mode !== 'live') return;
  showLocation(wrapper,state);
  if (state.adjustment?.name==='Greenbelt') wrapper.prepend(greenbeltSection(state,hostedDistricts));
  if (!state.mapping) wrapper.append(salesPanel(state));
}

async function startParcel(parcel, mode, taxYear, recheck = false) {
  const ticket = ++generation;
  const home = mode === 'live' ? await store.loadHome().catch(()=>null) : null;
  const saved = Boolean(home && home.parcel.id === parcel.id);
  const snapshot = saved ? await store.loadYear(parcel.id,taxYear).catch(()=>null) : null;
  if (generation !== ticket) return;
  state = {
    mode, mapping:mode==='live', scrollToMap:mode==='live' && openMap, year: taxYear, parcel, inputs: newInput(taxYear, mode === 'demo'),
    statement: null, stage: 'record', savings: newScenario(taxYear, mode === 'demo'),
    saved, savedYears: home?.years || [], lotPeers:[], checkedAt:snapshot?.checkedAt,
    ...snapshot?.draft,
    datedEvidence:snapshot?.datedEvidence && (!snapshot.caseEvidence || snapshot.caseEvidence.rows[0].sourceId === snapshot.datedEvidence.sourceId) ?
      snapshot.datedEvidence : {status:'loading'},
    caseEvidence:snapshot?.caseEvidence || {status:'loading',rows:[]},
  };
  openMap = false;
  if (mode !== 'demo') year.value = taxYear;
  renderRecord();
  if (mode === 'live') {
    if (saved && !snapshot) persist();
    refreshRecords(recheck);
  }
}

async function offerSavedHome(autoOpen = false) {
  const target = document.querySelector('#saved-home');
  const ticket = generation;
  target.replaceChildren();
  const home = await store.loadHome().catch(()=>null);
  if (!home || generation !== ticket) return;
  const resume = () => startParcel(home.parcel,'live',defaultReviewYear,true);
  if (autoOpen && !address.value) resume();
  else target.append(button('Open saved home · '+home.parcel.address,resume,'text-button'));
}

function startManual() {
  if (!year.reportValidity()) return;
  const typed = parseAddressInput(address.value);
  startParcel({
    id:'', address: typed.address || 'Homeowner-entered property', zip:typed.zip,
    subdivision:'', acres:null, improvementYear:null, marketValue:null, appraisedValue:null,
  }, 'manual', Number(year.value));
}

function manualActions() {
  return group(button('Enter from my notice', startManual), link('Open district property search ↗', countySearch));
}

async function search(event) {
  event.preventDefault();
  const typed = parseAddressInput(address.value);
  const propertyId = /^[1-9]\d{0,11}$/.test(address.value.trim()) ? address.value.trim() : '';
  address.setCustomValidity(propertyId || typed.zip ? '' : 'Include the five-digit ZIP code or enter your numeric property ID.');
  if (!lookup.reportValidity()) return;
  reset();
  const ticket = generation;
  const taxYear = Number(year.value);
  document.querySelector('.season').hidden = true;
  results.setAttribute('aria-busy', 'true');
  results.replaceChildren(message('Searching county records…', 'Checking the Travis County parcel service.'));
  try {
    const parcels = propertyId ? [await findParcelById(propertyId)].filter(Boolean) : await searchParcels(typed.address,typed.zip);
    if (ticket !== generation) return;
    results.removeAttribute('aria-busy');
    if (!parcels.length) {
      results.replaceChildren(message('No matching property found', 'Check the house number, street direction and ZIP, or use the property ID on your notice.'), manualActions());
      return;
    }
    if (parcels.length === 1 && (propertyId || !/\b(?:UNIT|APT|STE|BLDG)\b|#/i.test(parcels[0].address) ||
        /\b(?:UNIT|APT|STE|BLDG|SUITE|APARTMENT|BUILDING)\b|#/i.test(typed.address))) {
      startParcel(parcels[0], 'live', taxYear);
      return;
    }
    markStep(2);
    const card = element('section', '', 'card');
    card.append(heading('Confirm your property', 'Choose the physical address and property ID that match your appraisal notice.'));
    for (const parcel of parcels) {
      const row = element('div', '', 'notice');
      row.append(element('strong', parcel.address), element('p', [parcel.zip, 'Property ID ' + parcel.id, parcel.subdivision].filter(Boolean).join(' · ')),
        button('Use this property', () => startParcel(parcel, 'live', taxYear), 'button'));
      card.append(row);
    }
    card.append(group(button('Change address', backToLookup), button('Enter from my notice', startManual)));
    results.replaceChildren(card);
    focusSection(card.querySelector('h2'));
  } catch {
    if (ticket !== generation) return;
    results.removeAttribute('aria-busy');
    results.replaceChildren(message('County lookup is unavailable', 'The parcel service could not return search results. You can retry or use the address and property details printed on your dated notice.', 'error'), manualActions());
  }
}

function modeTag() {
  const text = {
    demo:'Fictional example', live:'County record', manual:'Homeowner entry',
  };
  return element('span', text[state.mode], 'tag');
}

function identity() {
  const node = element('div', '', 'section-header');
  node.append(modeTag(), element('h2', state.parcel.address));
  const label = [state.parcel.zip, state.parcel.id && 'Property ID ' + state.parcel.id,
    state.parcel.subdivision, 'Review year ' + state.year].filter(Boolean);
  node.append(element('p', label.join(' · '), 'muted'));
  return node;
}

function metrics(items) {
  const dl = element('dl', '', 'grid-2');
  for (const [name,value] of items) {
    const pair = element('div', '', 'notice');
    pair.append(element('dt', name), element('dd', value));
    dl.append(pair);
  }
  return dl;
}

function areaLabel(value) {
  return Number.isFinite(value) && value > 0 ? acreageNumber.format(value) + ' sq ft' : 'Unavailable';
}

function datedRecords(evidence) {
  return Array.isArray(evidence.comparables) ? evidence.comparables : [];
}

function comparisonFinding(evidence) {
  const records = datedRecords(evidence);
  if (!records.length) return 'An appraised-value range needs verified comparison records.';
  const values = records.map(record => record.appraised).filter(value => Number.isFinite(value) && value > 0);
  if (!values.length) return 'The matched records have no usable appraised values to compare.';
  const low = Math.min(...values);
  const high = Math.max(...values);
  const own = evidence.subject.appraised;
  const pos = own > high ? 'above' : own < low ? 'below' : 'within';
  let description = values.length === 1 ? 'One comparable has an appraised value of ' + amount(low) + '.' :
    values.length + ' comparable homes have appraised values ' + (low === high ? 'of ' + amount(low) : 'from ' + amount(low) + ' to ' + amount(high)) + '.';
  if (values.length > 1 && Number.isFinite(own) && own > 0) {
    description += ' Your ' + evidence.year + ' appraised value falls ' + pos + ' that observed range.';
  }
  return description;
}

function upcomingNoticeText(evidence) {
  const targetYear = state.year;
  if (state.inputs.year === targetYear && state.inputs.noticeMarket != null) {
    return 'Your entered ' + targetYear + ' notice gives a proposed market value of ' + amount(state.inputs.noticeMarket) +
      '. A supportable protest value still needs evidence for that year and adjustments for material differences.';
  }
  return 'The ' + evidence.year + ' figures give you a baseline. A supportable ' + targetYear +
    ' protest value needs the proposed value on your ' + targetYear + ' notice and evidence for that year.';
}

function showDatedEvidence(target) {
  const evidence = state.datedEvidence;
  target.replaceChildren();
  if (evidence.status !== 'verified') {
    const loading = evidence.status === 'loading';
    target.append(element('h3','Dated appraisal evidence'),element('p',loading ?
      'Checking dated appraisal records for this parcel and similar homes…' :
      (evidence.reason || 'A dated appraisal record could not be verified for this parcel.') + ' Confirm your tax year and values on the official property record.', 'muted'));
    if (!loading) target.append(link('Find the dated county record ↗',state.parcel.recordUrl || countySearch));
    return;
  }
  const subject = evidence.subject;
  const records = datedRecords(evidence);
  target.append(element('h3',evidence.year + ' appraisal comparison'),
    element('p','Matched to county property ID ' + subject.id + '. Source figures are for tax year ' + evidence.year + '.', 'muted'),
    metrics([['Living area',areaLabel(subject.area)],['Year built',subject.yearBuilt || 'Unavailable'],
      ['Market value',amount(subject.market)],['Appraised value',amount(subject.appraised)]]));
  const details = [subject.classCode && 'Class ' + subject.classCode,subject.neighborhood && 'Neighborhood ' + subject.neighborhood].filter(Boolean);
  if (details.length) target.append(element('p',details.join(' · '), 'muted'));
  target.append(element('p','The roll’s appraised value is before caps and exemptions. Your statement lists the taxable value for each taxing unit.', 'muted'));
  target.append(element('h4','What the similar homes show'));
  if (evidence.reason) target.append(element('p',evidence.reason,'muted'));
  target.append(element('p',comparisonFinding(evidence),'evidence-finding'));
  if (records.length) {
    target.append(element('p','These properties have the same county class and neighborhood, living area within 15% and construction year within ten years. Condition and other differences still need review. These figures are county appraisals.', 'muted'));
    const table = element('table','','evidence-table');
    table.setAttribute('aria-label',evidence.year+' matched appraisal records');
    const headers = ['Property','Living area','Market value','Appraised value'];
    const hr = table.createTHead().insertRow();
    for (const label of headers) { const th = element('th',label); th.scope='col'; hr.append(th); }
    const body = table.createTBody();
    for (const record of records) {
      const row = body.insertRow();
      const property = row.insertCell();
      property.dataset.label = headers[0];
      property.append(element('strong',record.address || 'Property '+record.id),
        element('small',['ID '+record.id,record.yearBuilt && 'Built '+record.yearBuilt].filter(Boolean).join(' · ')));
      const values = [areaLabel(record.area),amount(record.market),amount(record.appraised)];
      values.forEach((value,i) => { const cell=row.insertCell(); cell.dataset.label=headers[i+1]; cell.textContent=value; });
    }
    target.append(table);
  }
  target.append(element('p',upcomingNoticeText(evidence),'evidence-next'));
  if (evidence.sourceUrl) target.append(link((evidence.sourceLabel || 'Official dated appraisal source')+' ↗', evidence.sourceUrl));
}

function datedSection() {
  const block = element('section','','dated-evidence');
  block.dataset.datedEvidence = '';
  block.setAttribute('aria-live','polite');
  showDatedEvidence(block);
  return block;
}

function refreshPlan() {
  const target = results.querySelector('[data-plan]');
  if (target) showPlan(target,state,hostedDistricts,()=>persist());
}

function annualPlan() {
  const target = element('section','','annual-plan');
  target.dataset.plan = '';
  target.setAttribute('aria-live','polite');
  showPlan(target,state,hostedDistricts,()=>persist());
  return target;
}

function updateDatedEvidence() {
  refreshPlan();
  const location = results.querySelector('[data-location]');
  if (location) displayLocation(location);
  const technical = results.querySelector('[data-technical-details]');
  if (technical) technical.replaceChildren(technicalDetails());
  const report = results.querySelector('[data-property-report]');
  if (report) showReport(report);
  const worksheet = results.querySelector('[data-case-worksheet]');
  if (worksheet) displayWorksheet(worksheet);
  const dated = results.querySelector('[data-dated-evidence]');
  if (!technical && dated) showDatedEvidence(dated);
}

function landRecord() {
  if (state.mode !== 'live' || state.caseEvidence?.status !== 'available') return null;
  return state.caseEvidence.rows.find(row => row.kind === 'land_peer_group' && row.verification?.countyRecord) || null;
}

function landComparison(row) {
  if (!row.peerCount) return 'The roll lists no other lots meeting all five comparison criteria.';
  return 'The ' + row.year + ' county roll values your ' + areaLabel(row.lotSqFt) + ' lot at ' + amount(row.landValue) + '. Among all ' +
    row.peerCount + ' other matching lots, ' + row.lowerCount + ' have lower land values, ' + row.equalCount +
    ' are equal and ' + row.higherCount + ' are higher. Their median is ' + amount(row.medianLandValue) + '.';
}

function propertyReport() {
  const row = landRecord();
  const dated = state.datedEvidence;
  const sample = state.mode === 'demo';
  const isLive = state.mode === 'live';
  const checkedHome = isLive && dated.status === 'verified';
  const comparables = checkedHome ? datedRecords(dated) : [];
  let title = isLive ? 'More evidence is needed to judge your appraisal' : 'Start with your appraisal notice';
  let next = 'Open your county property record and check the living area against a floor plan or measurement.';
  let action = 'Open my county record ↗';
  let appraisals = [];
  let record = [];
  if (row) {
    appraisals.push(landComparison(row));
    if (row.lowerTierCount) appraisals.push(row.lowerTierCount + (row.lowerTierCount === 1 ? ' matching lot has' : ' matching lots have') +
      ' a land value of ' + amount(row.lowerTierValue) + ', ' + amount(row.landValue - row.lowerTierValue) + ' less than yours.');
    if (row.peerCount) {
      title = row.landValue === row.medianLandValue ? 'Your land matches the median for similar lots' :
        row.landValue > row.medianLandValue ? 'Your land is valued above the median for similar lots' :
          'Your land is valued below the median for similar lots';
      const investigateLand = row.lowerCount > 0 && row.landValue >= row.medianLandValue;
      if (investigateLand) {
        if (row.landValue === row.medianLandValue) title = 'There’s a land value difference worth asking about';
        next = 'Ask TCAD for the land schedule and any location, frontage or site adjustments that explain the difference. Check the '+state.year+' notice before choosing a value.';
        action = 'Contact the appraisal district ↗';
      } else {
        next = 'Check the living area and condition on your property record against your own floor plan and photos.';
      }
    }
    if (state.adjustment) {
      const {label, factor, name} = state.adjustment;
      title = factor > 1 ? 'What supports the '+label+' premium?' : 'TCAD lowered the land value for '+name.toLowerCase();
      next = 'Check whether TCAD still applies this adjustment for '+state.year+'. ' +
        (factor < 1 ? 'Verify that the reduction reflects the actual conditions on your lot.' :
          'Ask for sales of similar homes with and without '+(name === 'Greenbelt' ? 'greenbelt frontage' : 'this feature')+
          '. Document January 1 conditions such as blocked views, limited access or drainage problems if they affect your lot.');
      action = 'Contact the appraisal district ↗';
    } else if (state.pattern?.distinctGroups) {
      next = 'Every cheaper lot differs in park adjacency. Ask TCAD whether it applied a location adjustment and which sales support it.';
    }
    if (row.homesteadApplied === true) record.push('The ' + row.year + ' roll shows a residence homestead exemption on this property.');
    else if (row.homesteadApplied === false) record.push('The ' + row.year + ' roll shows no residence homestead exemption. Check your eligibility and application history.');
  } else if (isLive) {
    appraisals.push(state.caseEvidence.status === 'loading' ? 'Checking all equal-size lots in your neighborhood…' :
      state.caseEvidence.reason || 'A comparison of all matching lots is unavailable for this address and year.');
  }
  if (checkedHome) {
    if (dated.reason) appraisals.push(dated.reason);
    if (comparables.length) {
      appraisals.push('For the entire home, your ' + dated.year + ' appraisal is ' + amount(dated.subject.appraised) + '. ' + comparisonFinding(dated));
      const values = comparables.map(home => home.appraised).filter(Number.isFinite);
      if (!row?.peerCount && !state.adjustment && values.length >= 2 && Number.isFinite(dated.subject.appraised)) {
        title = dated.subject.appraised > Math.max(...values) ? 'Your appraisal is above the similar homes we found' :
          dated.subject.appraised < Math.min(...values) ? 'Your appraisal is below the similar homes we found' : 'Your appraisal falls within the range of similar homes';
      }
    } else if (!dated.reason) appraisals.push('No dated similar-home appraisals were available for comparison.');
    record.push('The ' + dated.year + ' county record lists ' + areaLabel(dated.subject.area) + ' of living area' +
      (dated.subject.yearBuilt ? ' and a construction year of ' + dated.subject.yearBuilt : '') + '. A floor plan or measurement can confirm these details.');
  } else if (isLive) {
    appraisals.push(dated.status === 'loading' ? 'Checking dated home appraisals…' : dated.reason || 'Dated home appraisals are unavailable.');
  }
  if (!row && isLive && dated.status === 'loading' && state.caseEvidence.status === 'loading') title = 'Checking your county records…';
  let recordStatus = row?.homesteadApplied === true ? 'Homestead on record' : 'Needs documents';
  if (sample) {
    title = 'The sample floor plan shows a smaller home';
    appraisals = ['The fictional notice lists a market value of $420,000. This example has no verified county comparison.'];
    record = ['The sample notice lists 2,200 sq ft. The sample floor plan shows 2,050 sq ft, a difference of 150 sq ft.'];
    recordStatus = 'Sample discrepancy';
    next = 'Compare the sample floor plan with the living area on the notice.';
    action = 'Review sample documents';
  } else if (!isLive) {
    appraisals = ['A county parcel must be matched before nearby appraisals can be checked.'];
    next = 'Enter the facts from your dated appraisal notice to prepare a review.';
    action = 'Add my notice details';
  }
  if (!record.length) record.push('Check the living area, condition and homestead entry on your dated property record.');
  if (isLive && !row?.peerCount && row?.homesteadApplied === false) {
    next = 'Check residence homestead eligibility and confirm the exemption status with the district.';
    action = 'Check homestead eligibility ↗';
  }
  if (isLive && row?.homesteadApplied !== false && row?.homesteadApplied !== true) record.push('Homestead status is unknown. Check the exemption entry on your dated county record.');
  const ownerEvidence = state.inputs.evidence && !sample;
  if (ownerEvidence && state.inputs.issue === 'record' && isLive) record.push('Your note describes a possible record error. Compare your document with the official record.');
  const appraisalStatus = row || comparables.length ? 'County records' : sample ? 'Fictional example' :
    isLive && (dated.status === 'loading' || state.caseEvidence.status === 'loading') ? 'Checking' : 'Data unavailable';
  return {
    title, next, action,
    actionUrl: action.startsWith('Contact the appraisal') ? 'https://traviscad.org/contact' :
      action.startsWith('Check homestead') ? countyExemptions : state.parcel.recordUrl || countySearch,
    checks: [
      {label:'County appraisals',status:appraisalStatus,lines:appraisals},
      {label:'Comparable sales',status:'Needs closed sales',lines:[ownerEvidence && state.inputs.issue === 'market' ?
        'You added a market-evidence note. Check the actual closing date, price and source for each sale.' :
        'No verified sale prices are available in these records. A dated closing document for a similar home would help test the county’s market value.']},
      {label:'Property details and exemptions',status:recordStatus,lines:record},
    ],
  };
}

function showReport(target) {
  const report = propertyReport();
  const row = landRecord();
  const next = element('section','','next-step');
  const finding = state.adjustment ? report.title : row?.lowerCount ? row.lowerCount+' of '+row.peerCount+
    (row.peerCount === 1 ? ' matching lot is' : row.lowerCount === 1 ? ' matching lots is' : ' matching lots are')+' valued lower' : report.title;
  next.append(element('h2',finding));
  if (row?.lowerCount && !state.adjustment) {
    next.append(element('p','Your '+row.year+' land value is '+amount(row.landValue)+
      (row.landValue === row.medianLandValue ? ', the median for matching lots.' : '. The median for matching lots is '+amount(row.medianLandValue)+'.'),'roll-brief'));
  }
  if (row && state.year > row.year && state.parcel.marketValue > 0 && state.parcel.marketValue !== row.market) {
    next.append(element('p','The county map now shows a different market value of '+amount(state.parcel.marketValue)+
      '. The map has no tax year. Verify it on your notice before using it.','notice'));
  }
  next.append(element('p',report.next));
  if (state.stage === 'record') {
    const actions = group(button('Prepare my case',renderSummary,'button'),
      button('Add or edit notice',renderForm));
    if (state.greenbelts) {
      const n = greenbeltResults(state.greenbelts).lower.length;
      actions.append(button(n?'Map '+n+' lower greenbelt premiums ↓':'Compare greenbelt premiums ↓',
        ()=>results.querySelector('.gb-review')?.scrollIntoView({block:'start'}),'text-button'));
    }
    if (state.mode === 'live') actions.append(link(report.action,report.actionUrl,'support-link'));
    next.append(actions);
  }
  const checks = element('div','','checks');
  for (const check of report.checks) {
    const section = element('section','','strategy-check');
    const header = element('div','','check-header');
    header.append(element('h3',check.label),element('span',check.status,'check-status'));
    section.append(header,...check.lines.map(line => element('p',line)));
    if (check.label === 'Comparable sales') section.append(element('p','If you file a protest, request the sales the district used in its evidence packet.'),link('District protest and evidence instructions ↗',countyProtests));
    checks.append(section);
  }
  const findings = disclosure('Appraisals, sales and exemptions',checks);
  findings.open = Boolean(target.querySelector('details')?.open);
  target.replaceChildren(next,findings);
}

function lotTable(peers) {
  const table = element('table','','lot-table');
  table.setAttribute('aria-label','All other matching lots');
  const headers = table.createTHead().insertRow();
  for (const label of ['Property ID and address','Land','Whole market']) {
    const col = element('th',label);
    col.scope = 'col';
    headers.append(col);
  }
  const body = table.createTBody();
  for (const peer of peers) {
    const row = body.insertRow();
    const property = row.insertCell();
    property.append(link(peer.id,'https://travis.prodigycad.com/property-detail/'+peer.id));
    if (peer.address) property.append(element('small',peer.address));
    row.insertCell().textContent = amount(peer.land);
    row.insertCell().textContent = amount(peer.market);
  }
  return table;
}

function reportSection() {
  const block = element('div');
  block.dataset.propertyReport = '';
  block.setAttribute('aria-live','polite');
  showReport(block);
  return block;
}

function technicalDetails() {
  const row = landRecord();
  const body = element('div');
  if (row) {
    const criteria = 'The land comparison includes every other lot in the indexed group with the same recorded area, subdivision, neighborhood, land valuation method and land class. Site differences such as frontage, access and slope can affect land values.';
    body.append(element('h3','Matching land records'),element('p',criteria),element('p',landComparison(row)),
      link(row.sourceLabel || 'County appraisal roll ↗',row.sourceUrl));
    if (state.lotPeers.length) {
      body.append(element('p','All '+state.lotPeers.length+' other qualifying lots in the '+row.year+' roll. Check current addresses and site differences with TCAD.','muted'),lotTable(state.lotPeers));
    }
  }
  if (state.mode === 'live') {
    body.append(datedSection(),element('p','County property ID '+state.parcel.id + (state.parcel.subdivision ? ' · '+state.parcel.subdivision : ''),'muted'));
    if (acreageLabel(state.parcel)) body.append(element('p',acreageLabel(state.parcel),'muted'));
    body.append(link('Open county property record ↗',state.parcel.recordUrl || countySearch));
  } else {
    body.append(element('p',state.mode === 'demo' ? 'This walkthrough uses fictional property records.' : 'A county parcel has not been matched for this entry.'));
  }
  return body;
}

function timeline() {
  return buildProtestTimeline(state.inputs);
}

function timelineSection() {
  const plan = timeline();
  const list = element('ol','','case-timeline');
  for (const step of plan.steps) {
    const item = element('li');
    item.append(element('h3',step.title),element('p',step.when+' · '+step.status,'timeline-date'),element('p',step.detail));
    list.append(item);
  }
  const links = element('div','','timeline-sources');
  for (const source of plan.sources) links.append(link(source.label+' ↗',source.url));
  return disclosure(state.year+' protest timeline',list,links);
}

function casePaperwork() {
  const i = state.inputs;
  const land = landRecord();
  const dated = state.datedEvidence;
  const own = state.parcel;
  const selected = issueOptions.find(([id]) => id && id === i.issue);
  const fields = [
    ['Tax year',String(state.year)],['Appraisal district','Travis Central Appraisal District'],
    ['Property address',[own.address,own.zip].filter(Boolean).join(' ')],
    ['County property ID',own.id || 'Copy from your notice'],
    ['Grounds you selected',selected ? selected[1] : 'Choose any grounds your current-year evidence supports on the official form.'],
    ['Proposed market value on your notice',i.noticeMarket == null ? 'Add from your notice' : amount(i.noticeMarket)],
    ['Your opinion of value',i.requestedValue == null ? 'Leave open until the evidence supports an amount.' : amount(i.requestedValue)+' (homeowner-entered)'],
  ];
  const missing = [];
  if (i.noticeMarket == null) missing.push('Your '+state.year+' Notice of Appraised Value, including the proposed value, mailing date and protest deadline.');
  else if (!i.mailedDate || !i.deadline) missing.push('The mailing date and deadline from your '+state.year+' notice.');
  if (land?.lowerCount > 0) missing.push('The district’s land worksheets and site adjustments explaining the difference among equal-size lots.');
  if (!i.evidence || !i.issue) missing.push('A dated document supporting the issue you choose, such as a floor plan, repair estimate or closed-sale record.');
  else missing.push('Attach the original document described in your note and identify the page or photo that supports the disputed fact.');
  missing.push('Your name, mailing address, contact details and signature on the official filing form.');
  const subject = own.address + (own.id ? ' (property '+own.id+')' : '');
  const questions = ['Please provide the property record and the comparable properties, adjustments and calculations used to value '+subject+' for '+state.year+'.'];
  if (land?.lowerCount > 0) questions.push('In the '+land.year+' roll, '+land.lowerCount+(land.lowerCount === 1 ? ' other matching lot has' : ' other matching lots have')+
    ' a lower land value than mine. Please provide the land schedule and explain any location, access or frontage adjustments for these lots.');
  else if (dated.status === 'verified') questions.push('Please provide the measurements and features used for the recorded '+areaLabel(dated.subject.area)+' of living area.');
  if (state.adjustment) questions.push('The 2026 roll shows a '+state.adjustment.label+
    (state.adjustment.factor>1?' premium':' reduction')+'. Does it apply for '+state.year+'? Please identify the site condition, how it was measured and the paired sales supporting that percentage.');
  else if (state.pattern?.parkId) questions.push('Please explain whether the boundary with park parcel '+state.pattern.parkId+' affects the land value and provide the supporting sales.');
  if (state.greenbelts) {
    const ids=greenbeltResults(state.greenbelts).lower.slice(0,3).map(p=>p.id);
    if (ids.length) questions.push('How do the site and market conditions here differ from the 2026 Greenbelt parcels with lower percentages (TCAD '+ids.join(', ')+')?');
  }
  if (state.mode === 'live' || i.issue === 'market') questions.push('Please include the sales considered and a reasonable number of relevant comparable sales with closing dates, prices and adjustments.');
  return {fields,missing,request:questions.join(' ')};
}

function displayWorksheet(node) {
  const paperwork = casePaperwork();
  const fields = element('dl','','worksheet-fields');
  for (const [name,value] of paperwork.fields) {
    const row = element('div');
    row.append(element('dt',name),element('dd',value));
    fields.append(row);
  }
  const list = element('ul');
  for (const item of paperwork.missing) list.append(element('li',item));
  const furnishing = element('div','','packet-documents');
  furnishing.append(element('h3','Documents and details to add'),list);
  const request = sectionTitle('Draft evidence request','Use this wording when you request the district’s evidence. Review it before sending.');
  request.append(element('p',paperwork.request,'request-text'));
  node.replaceChildren(heading('Filing worksheet','Use these entries to complete the district’s online filing or the Property Owner’s Notice of Protest (Form 50-132).'),
    fields,furnishing,request,group(link('Open official Form 50-132 (PDF) ↗',protestForm),link('Open Travis County’s filing portal ↗',filingPortal)));
}

function worksheetSection() {
  const node = element('section','','case-worksheet');
  node.dataset.caseWorksheet = '';
  displayWorksheet(node);
  return node;
}

function appendixText() {
  const paperwork = casePaperwork();
  const plan = timeline();
  const sections = ['Draft filing worksheet',...paperwork.fields.map(([k,v])=>k+' — '+v),
    'Documents and details to add',...paperwork.missing,'Draft evidence request',paperwork.request,
    'Official Form 50-132: '+protestForm,'Official filing portal: '+filingPortal,'District filing instructions: '+countyProtests,state.year+' protest timeline'];
  for (const item of plan.steps) sections.push(item.title+' — '+item.when+' · '+item.status+'. '+item.detail);
  for (const source of plan.sources) sections.push(source.label+' — '+source.url);
  return sections;
}

function renderRecord() {
  state.stage = 'record';
  markStep(2);
  const card = element('article','','card report-card print-summary');
  const header = element('header','','home-header');
  const title = element('div');
  title.append(element('p',state.year+' review · '+(state.mode === 'demo' ? 'Fictional example' :
    state.mode === 'manual' ? 'Homeowner entry' : 'Property '+state.parcel.id),'eyebrow'),
    element('h1',state.mode === 'live' ? state.parcel.address.toLowerCase() : state.parcel.address));
  const sub = [state.parcel.subdivision,state.parcel.zip].filter(Boolean).join(' · ');
  if (sub) title.append(element('p',sub,'report-address'));
  header.append(title);
  if (state.mode === 'live') header.append(savedControls());
  const freshness = element('p','','muted freshness');
  freshness.setAttribute('role','status');
  freshness.dataset.freshness = '';
  const detailsBody = element('div');
  detailsBody.dataset.technicalDetails = '';
  detailsBody.append(technicalDetails());
  const optional = disclosure('County records and comparison details',detailsBody);
  const feedback = element('div','','no-print');
  feedback.setAttribute('role','status');
  card.append(header,freshness,annualPlan());
  if (state.saved) card.append(evidenceFiles(state));
  card.append(reportSection(),locationSection(),optional,timelineSection());
  if (state.mode === 'demo' || estimateTaxSavings(state.savings).available) {
    card.append(disclosure(state.mode === 'demo' ? 'Sample statement-based savings' : 'Statement-based savings',savingsPanel(state.savings)));
  }
  card.append(group(button('Print / Save PDF',() => window.print(),'text-button'),
    button('Copy property check',() => copyText(summaryText(),feedback),'text-button'),
    button('Change property',backToLookup,'text-button')),feedback);
  results.replaceChildren(card);
  refreshStatus();
  focusSection(card.querySelector('h1'));
}

function control(labelText, name, kind, value, options = {}) {
  const label = element('label', '', 'field');
  label.append(element('span', labelText));
  const node = document.createElement(kind === 'select' || kind === 'textarea' ? kind : 'input');
  node.name = name;
  if (node.tagName === 'INPUT') node.type = kind;
  if (kind === 'select') {
    for (const [key,title] of options.choices) node.append(new Option(title, key));
  }
  for (const [key, attr] of Object.entries(options)) {
    if (key !== 'choices' && key !== 'help') node.setAttribute(key, String(attr));
  }
  node.value = value ?? '';
  label.append(node);
  if (options.help) label.append(element('small', options.help, 'muted'));
  return label;
}

const moneyField = {min:'0', step:'0.01', inputmode:'decimal'};
const homesteadOptions = [['unknown','I need to check'],['confirmed','Applied on my dated record'],['absent','Absent on my dated record']];
const issueOptions = [['','Choose an issue if you have one'],['record','A property detail appears incorrect'],['condition','Damage or condition affects the property'],['market','Documented sales suggest a different market value'],['equity','Similar homes have different appraisals']];
const ceilingOptions = [['unknown','I need to check'],['no','No tax ceiling applies'],['yes','A tax ceiling applies']];

function newScenario(referenceYear, sample) {
  return {
    upcomingYear: referenceYear, rateYear: sample ? 2026 : null, ceilingApplies: sample ? false : null, confirmedInputs: sample,
    units: sample ? [
      {name:'Example City', ratePer100:0.4, baselineTaxable:300000, scenarioTaxable:290000},
      {name:'Example School District', ratePer100:1, baselineTaxable:200000, scenarioTaxable:190000},
    ] : [{name:'', ratePer100:null, baselineTaxable:null, scenarioTaxable:null}],
  };
}

function savingsPanel(scenario) {
  const estimate = estimateTaxSavings(scenario);
  const area = element('section', '', 'savings-panel');
  area.append(element('h3', state.mode === 'demo' ? 'Estimated annual tax savings' : 'Statement-based annual tax savings'));
  if (estimate.available) {
    area.append(element('p', amount(estimate.savings), 'savings-number'));
    const comparison = element('dl', '', 'savings-comparison');
    for (const [label,value] of [['Baseline annual tax',estimate.baseline], ['After the change',estimate.scenario]]) {
      const line = element('div');
      line.append(element('dt',label), element('dd', amount(value)));
      comparison.append(line);
    }
    area.append(comparison);
  } else {
    area.append(element('p', 'Estimate pending', 'savings-pending'));
  }
  if (estimate.annualLabel) area.append(element('p', estimate.annualLabel));
  if (estimate.reason) area.append(element('p', estimate.reason, 'muted'));
  if (state.mode === 'demo') area.append(element('strong','Fictional scenario'));
  return area;
}

const issueChecklist = {
  record:[
    'The dated county property record or sketch, with the disputed feature marked.',
    'A builder floor plan, survey or measurement showing the correct detail. Compare the same definition of living area.',
  ],
  condition:[
    'Dated photos or an inspection showing what was damaged as of January 1 of the review year.',
    'An itemized estimate describing the repairs, date, cost and affected area. Explain how the condition bears on value.',
  ],
  market:[
    'Documented nearby closed sales around January 1. Record each address, sale date, actual price and source.',
    'Compare living area, age, condition and location. Explain any material differences from your home.',
  ],
  equity:[
    'Gather three to five similar property appraisals for the same tax year and the same value field.',
    'Record each property ID, living area, location and condition. Explain differences and any supported adjustments.',
  ],
};
function checklistItems(issue) {
  return issueChecklist[issue] || ['Find the dated appraisal notice and confirm the property ID and year.',
    'Choose the issue you found to see the documents that can support it.'];
}
function evidenceChecklist(issue) {
  const section = sectionTitle('Evidence checklist');
  const list = element('ul');
  for (const item of checklistItems(issue)) list.append(element('li',item));
  section.append(list,link('Texas Comptroller evidence guide ↗', evidenceGuide));
  return section;
}
function sectionTitle(title, detail) {
  const group = element('div');
  group.append(element('h3',title));
  if (detail) group.append(element('p',detail,'muted'));
  return group;
}

function tick(labelText, name, checked) {
  const label = element('label','', 'check-field');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.name = name;
  input.checked = checked;
  label.append(input, document.createTextNode(' ' + labelText));
  return label;
}

function scenarioForm() {
  const block = element('section','','savings-form');
  const totals = element('div');
  const settings = element('div','','grid-3');
  const sc = state.savings;
  let derivedFromNotice = sc.derivedFromNotice === true;
  settings.append(
    control('Projection year','upcomingYear','number',sc.upcomingYear,{min:'2000',max:'2100',step:'1'}),
    control('Tax rate year','rateYear','number',sc.rateYear,{min:'2000',max:'2100',step:'1',placeholder:'e.g. 2026'}),
    control('Tax ceiling','ceiling','select',sc.ceilingApplies == null ? 'unknown' : sc.ceilingApplies ? 'yes' : 'no',{choices:ceilingOptions}),
  );
  const entries = element('div','','units');
  const addRow = button('Add taxing unit', () => {
    const row = unitRow({name:'',ratePer100:null,baselineTaxable:null,scenarioTaxable:null});
    entries.append(row);
    confirmBox.checked = false;
    refresh();
    persist();
    row.querySelector('input').focus();
  });
  const standard = tick('Only the standard residence homestead exemption applies, with no new improvements.','standardHomestead',derivedFromNotice);
  const presetHint = element('p','','muted');
  presetHint.setAttribute('role','status');
  const useAustin = button('Use Austin 2026 rates', () => {
    const form = block.closest('form');
    const baseline = numberFrom(form,'noticeCapped');
    const target = numberFrom(form,'requestedValue');
    const isHomestead = form.elements.homestead.value === 'confirmed' && form.elements.ownerOccupies.checked;
    const useConfirmedValues = standard.querySelector('input').checked && isHomestead && baseline != null && target != null;
    const filled = useConfirmedValues ? buildAustinScenario({
      baselineAppraised:baseline,scenarioAppraised:Math.min(baseline,target),baselineHomestead:true,scenarioHomestead:true,
    }, hostedDistricts) : [];
    derivedFromNotice = filled.length > 0;
    entries.replaceChildren(...(filled.length ? filled : austinRateRows(hostedDistricts)).map(unitRow));
    block.querySelector('[name="rateYear"]').value='2026';
    confirmBox.checked=false;
    presetHint.textContent=filled.length ?
      'Estimated taxable amounts use your confirmed standard homestead, capped value and proposed value. Check all five districts, amounts and any additional units against your statement.' :
      'Five adopted rates added. Enter each unit’s taxable values after exemptions. Check that every unit on your statement is included.';
    presetHint.textContent += hostedDistricts ? ' Rates loaded from LoPro’s hosted 2026 tax table.' : ' Rates loaded from LoPro’s bundled 2026 tax table.';
    refresh();
    persist();
  });
  const confirmLabel = tick('I included every taxing unit and checked each rate and after-exemption taxable amount.', 'confirmedInputs',sc.confirmedInputs);
  const confirmBox = confirmLabel.querySelector('input');
  function unitRow(unit) {
    const row = element('fieldset','','unit-row');
    row.append(element('legend','Taxing unit'),
      control('Unit name','unitName','text',unit.name,{placeholder:'e.g. Austin ISD',maxlength:100}),
      control('Rate per $100','unitRate','number',unit.ratePer100,{min:0,step:'any',inputmode:'decimal'}),
      control('Baseline taxable value ($)','unitBaseline','number',unit.baselineTaxable,moneyField),
      control('Scenario taxable value ($)','unitScenario','number',unit.scenarioTaxable,moneyField),
      button('Remove unit',() => {
        row.remove();
        confirmBox.checked = false;
        refresh();
        persist();
      },'button tertiary'));
    return row;
  }
  for (const unit of sc.units) entries.append(unitRow(unit));
  function refresh() {
    const number = input => input.value === '' || !Number.isFinite(input.valueAsNumber) ? null : input.valueAsNumber;
    const get = name => block.querySelector('[name="' + name + '"]');
    const units = Array.from(entries.children, row => {
      const [name,rate,baseline,scenario] = row.querySelectorAll('input');
      return {name:name.value.trim(),ratePer100:number(rate),baselineTaxable:number(baseline),scenarioTaxable:number(scenario)};
    });
    const ceiling = get('ceiling').value;
    state.savings = {
      units, derivedFromNotice, upcomingYear:number(get('upcomingYear')), rateYear:number(get('rateYear')), confirmedInputs:confirmBox.checked,
      ceilingApplies:ceiling === 'unknown' ? null : ceiling === 'yes',
    };
    totals.replaceChildren(savingsPanel(state.savings));
  }
  block.append(totals, sectionTitle('Compare taxable values from your statement','Use every taxing unit on your statement. Baseline and scenario values are taxable amounts after that unit’s exemptions.'),
    link('Find your official tax statement ↗',taxOffice), settings,
    sectionTitle('Austin rate preset','Use the five common Austin taxing units, or enter your districts below. Your statement determines which units apply.'),
    standard,group(useAustin,link('Official 2026 rates ↗',rateSource)),presetHint,entries,group(addRow),confirmLabel);
  function clearDerivedAmounts() {
    if (!derivedFromNotice) return;
    derivedFromNotice = false;
    for (const input of entries.querySelectorAll('[name="unitBaseline"],[name="unitScenario"]')) input.value = '';
    confirmBox.checked = false;
    presetHint.textContent = 'The notice or exemption assumptions changed. Apply the Austin preset again or enter updated taxable amounts.';
    refresh();
  }
  block.addEventListener('notice-input-changed', clearDerivedAmounts);
  block.addEventListener('input', event => {
    if (event.target.name === 'standardHomestead' && !event.target.checked) clearDerivedAmounts();
    if (event.target !== confirmBox) confirmBox.checked = false;
    refresh();
  });
  refresh();
  return block;
}

function renderForm() {
  state.stage = 'review';
  markStep(3);
  const form = element('form', '', 'card');
  const inputs = state.inputs;
  const scenario = scenarioForm();
  form.addEventListener('input', event => {
    if (['noticeCapped','noticeMarket','requestedValue','homestead','ownerOccupies'].includes(event.target.name))
      scenario.dispatchEvent(new Event('notice-input-changed'));
  });
  form.append(identity());
  if (state.saved) {
    const status = element('p','Changes save automatically in this browser.','muted');
    status.dataset.saveStatus='';
    form.append(status);
  }
  form.append(sectionTitle('Add what you have', 'The county evidence is already in your packet. Leave these fields blank until your '+state.year+' notice or supporting document is available.'));
  const dates = element('div','','grid-2');
  const afterJan = {min:state.year+'-01-01'};
  dates.append(control('Mailing or electronic delivery date','mailedDate','date',inputs.mailedDate,afterJan),
    control('Deadline printed on your notice','deadline','date',inputs.deadline,afterJan));
  const amounts = element('div','','grid-2');
  amounts.append(control('Proposed market value ($)','noticeMarket','number',inputs.noticeMarket,moneyField),
    control('Net appraised value before exemptions ($)','noticeCapped','number',inputs.noticeCapped,moneyField));
  form.append(amounts,dates,
    control('Reason to review','issue','select',inputs.issue,{choices:issueOptions}),
    control('Supporting document and specific fact','evidence','textarea',inputs.evidence,{
      rows:3,maxlength:3000,placeholder:'Example: My dated floor plan lists 2,050 sq ft. My appraisal notice lists 2,200 sq ft.',
    }));
  const extra = element('div','','grid-2');
  extra.append(control('Value you can support, if known ($)','requestedValue','number',inputs.requestedValue,moneyField),
    control('Hearing date from your hearing notice','hearingDate','date',inputs.hearingDate,afterJan),
    control('Homestead exemption on your dated record','homestead','select',inputs.homestead,{choices:homesteadOptions}),
    tick('I own this home and occupy it as my primary residence.','ownerOccupies',inputs.ownerOccupies));
  const checklist = element('div');
  checklist.append(evidenceChecklist(inputs.issue));
  form.elements.issue.addEventListener('change',event => checklist.replaceChildren(evidenceChecklist(event.target.value)));
  form.append(disclosure('Additional notice, exemption and hearing details',extra),
    disclosure('Documents for this issue',checklist),disclosure('Calculate savings from my tax statement',scenario));
  const submit = element('button','Update my draft packet','button');
  submit.type = 'submit';
  form.append(group(submit,button('Back to property', () => { captureInputs(); renderRecord(); })));
  function captureInputs() {
    state.inputs = {
      year:state.year,homestead:form.elements.homestead.value,ownerOccupies:form.elements.ownerOccupies.checked,
      noticeMarket:numberFrom(form,'noticeMarket'),noticeCapped:numberFrom(form,'noticeCapped'),requestedValue:numberFrom(form,'requestedValue'),
      issue:form.elements.issue.value,evidence:form.elements.evidence.value.trim(),deadline:form.elements.deadline.value,
      mailedDate:form.elements.mailedDate.value,hearingDate:form.elements.hearingDate.value,
    };
    const nextStatement = assessReview(state.inputs).statement;
    if ((state.generatedStatement ?? assessReview(inputs).statement) !== nextStatement) state.statement = null;
    state.generatedStatement = nextStatement;
    persist();
  }
  form.addEventListener('input', event => {
    if (['requestedValue','noticeCapped','noticeMarket'].includes(event.target.name)) state.reduction = null;
    captureInputs();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    captureInputs();
    renderSummary();
  });
  results.replaceChildren(form);
  focusSection(form.querySelector('h2'));
}

function summaryText() {
  const findings = assessReview(state.inputs);
  const estimate = estimateTaxSavings(state.savings);
  const lines = [
    'LoPro draft protest packet · ' + state.year, state.parcel.address,
    state.mode === 'demo' ? 'FICTIONAL EXAMPLE' : state.mode === 'manual' ? 'Homeowner-entered property' : 'County property ID ' + state.parcel.id,
  ];
  const report = propertyReport();
  lines.push('Prepared for homeowner review. Filing and signature are completed separately with the district.');
  lines.push(report.title, 'Your next step: '+report.next);
  if (state.mode === 'live') lines.push(report.actionUrl);
  for (const check of report.checks) lines.push(check.label+' · '+check.status,...check.lines);
  lines.push('For verified prices, use dated closing documents or request the district’s evidence packet after filing: '+countyProtests);
  const land = landRecord();
  if (land) {
    lines.push('Land comparison source: '+land.sourceUrl);
    for (const p of state.lotPeers) lines.push(['Property '+p.id,p.address,'Land '+amount(p.land),'Market '+amount(p.market)].filter(Boolean).join(' · '));
  }
  if (state.adjustment) lines.push(state.adjustment.description,'Source: https://traviscad.org/publicinformation/');
  if (state.greenbelts) lines.push(...comparisonText(state.greenbelts));
  if (state.pattern) lines.push(locationFinding(state.pattern,state.adjustment));
  if (state.flood) lines.push(state.flood.summary,state.flood.url);
  if (state.geography) {
    const deeds = transferLeads(state.geography,state.year);
    if (deeds.length) lines.push('Recent subdivision deeds to verify. No closing prices are supplied by this source.',
      ...deeds.slice(0,5).map(p=>[p.address,p.date,p.deed].join(' · ')));
  }
  if (!estimate.available) lines.push(...planText(state,hostedDistricts));
  if (state.mode === 'live') {
    const dated = state.datedEvidence;
    if (dated.status === 'verified') {
      const record = dated.subject;
      lines.push(dated.year+' dated appraisal: '+areaLabel(record.area)+', market '+amount(record.market)+', appraised '+amount(record.appraised)+'.',
        dated.reason, comparisonFinding(dated), upcomingNoticeText(dated));
      for (const comp of datedRecords(dated)) lines.push([comp.address,'ID '+comp.id,areaLabel(comp.area),'Market '+amount(comp.market),'Appraised '+amount(comp.appraised)].join(' · '));
      if (dated.sourceUrl) lines.push('Dated appraisal source: '+dated.sourceUrl);
    } else lines.push('Dated appraisal evidence: '+(dated.status === 'loading' ? 'Lookup in progress' : 'Unavailable')+'.');
  }
  if (estimate.available || state.mode === 'demo') {
    lines.push('Statement-based annual tax savings: ' + (estimate.available ? amount(estimate.savings) : 'Estimate pending'),
      estimate.annualLabel, estimate.reason);
    if (estimate.available) lines.push('Baseline annual tax: '+amount(estimate.baseline),'After the change: '+amount(estimate.scenario));
  }
  if (state.inputs.evidence || state.inputs.noticeMarket != null || state.inputs.noticeCapped != null || state.inputs.homestead !== 'unknown') {
    lines.push(findings.action,findings.reason,findings.nextStep,findings.impact);
    lines.push('Review-year notice market value: '+amount(state.inputs.noticeMarket),
      'Review-year net appraised value: '+amount(state.inputs.noticeCapped));
  }
  if (estimate.available) {
    for (const unit of state.savings.units) {
      lines.push(unit.name+': '+unit.ratePer100+' per $100, taxable value '+amount(unit.baselineTaxable)+' → '+amount(unit.scenarioTaxable));
    }
  }
  if (acreageLabel(state.parcel)) lines.push(acreageLabel(state.parcel));
  if (state.mode === 'live') lines.push('County record: '+(state.parcel.recordUrl || countySearch));
  if (state.inputs.evidence) lines.push('Homeowner evidence: '+state.inputs.evidence);
  if (state.inputs.issue) lines.push('Evidence checklist:', ...checklistItems(state.inputs.issue));
  if (state.statement != null) lines.push(state.statement);
  if (state.inputs.deadline) lines.push('Deadline from homeowner’s notice: '+state.inputs.deadline);
  lines.push(...appendixText());
  return lines.filter(Boolean).join('\n\n');
}

async function copyText(text, target) {
  try {
    await navigator.clipboard.writeText(text);
    target.textContent = 'Copied.';
  } catch {
    const field = document.createElement('textarea');
    field.setAttribute('aria-label','Text to copy');
    field.value = text;
    target.replaceChildren(document.createTextNode('Select and copy the text below.'),field);
    field.focus();
    field.select();
  }
}

function renderSummary() {
  state.stage = 'summary';
  markStep(4);
  const findings = assessReview(state.inputs);
  const section = element('section','','card print-summary');
  const cover = element('header','','packet-cover');
  cover.append(element('p',state.mode === 'demo' ? 'FICTIONAL EXAMPLE' : 'Prepared for homeowner review','eyebrow'),
    element('h1','Your '+state.year+' draft protest packet'),
    element('p',state.parcel.address+' · Prepared '+dateLabel(new Date())),
    element('p','Your evidence, filing worksheet and timeline are ready to review. You can add your notice when it arrives. Filing and signing take place separately with the district.','muted'));
  const feedback = element('div','','no-print');
  feedback.setAttribute('role','status');
  cover.append(group(button('Print / Save PDF',() => window.print(),'button'),button('Copy packet',() => copyText(summaryText(),feedback)),
    button('Add or edit notice details',renderForm,'text-button')),feedback);
  const freshness = element('p','','muted freshness');
  freshness.setAttribute('role','status');
  freshness.dataset.freshness = '';
  section.append(cover,freshness,annualPlan(),worksheetSection());
  if (state.saved) section.append(evidenceFiles(state));
  section.append(timelineSection(),reportSection(),locationSection());
  const detailsBody = element('div');
  detailsBody.dataset.technicalDetails = '';
  detailsBody.append(technicalDetails());
  section.append(disclosure('County records and comparison details',detailsBody));
  if (state.mode === 'demo' || estimateTaxSavings(state.savings).available) section.append(savingsPanel(state.savings));
  const decision = element('section','','notice');
  decision.append(element('h3',findings.action),element('p',findings.reason),
    element('p',findings.nextStep),element('p',findings.impact,'muted'));
  if (state.inputs.issue || state.inputs.homestead !== 'unknown' || state.inputs.noticeMarket != null || state.inputs.evidence) section.append(decision);
  if (estimateTaxSavings(state.savings).available) {
    const assumptions = sectionTitle('Projection inputs', 'Taxable amounts before and after the modeled change, using the same adopted rate for each unit.');
    const list = element('ul');
    for (const unit of state.savings.units) {
      list.append(element('li',unit.name+' · '+unit.ratePer100+' per $100 · '+amount(unit.baselineTaxable)+' → '+amount(unit.scenarioTaxable)));
    }
    assumptions.append(list);
    section.append(assumptions);
  }
  const facts = sectionTitle('Dated notice details',state.mode === 'demo' ? 'Fictional sample notice' : 'Homeowner-entered figures from the selected year.');
  facts.append(metrics([['Notice market value',amount(state.inputs.noticeMarket)],['Net appraised value',amount(state.inputs.noticeCapped)]]),
    element('p','Homestead exemption: ' + homesteadOptions.find(([k]) => k === state.inputs.homestead)[1]));
  if (acreageLabel(state.parcel)) facts.append(element('p',acreageLabel(state.parcel)));
  if (state.inputs.requestedValue != null) facts.append(element('p','Value entered by homeowner: '+amount(state.inputs.requestedValue)));
  if (state.inputs.deadline) facts.append(element('p','Deadline from your notice: '+state.inputs.deadline));
  if (state.inputs.evidence) facts.append(element('h4','Homeowner’s evidence'),element('p',state.inputs.evidence));
  section.append(disclosure('Entered notice details and supporting documents',facts,evidenceChecklist(state.inputs.issue)));
  if (findings.statement) {
    const statement = state.statement ?? findings.statement;
    state.statement = statement;
    const editor = control('Editable protest statement','statement','textarea',statement,{rows:5});
    editor.classList.add('screen-only');
    const printText = element('p',statement,'print-only');
    const copyStatus = element('span','','no-print');
    copyStatus.setAttribute('role','status');
    editor.addEventListener('input',e => {state.statement=e.target.value; printText.textContent=state.statement; persist();});
    const statementBlock = sectionTitle('Statement for your review','Check every fact against your supporting documents before submitting.');
    statementBlock.append(editor, printText, group(button('Copy statement',() => copyText(state.statement,copyStatus))),copyStatus);
    section.append(statementBlock);
  }
  const sources = sectionTitle('Official records and filing');
  const official = [[protestForm,'Property Owner’s Notice of Protest (Form 50-132)'],[filingPortal,'Official filing portal'],[countyExemptions,'Homestead eligibility'],[countyProtests,'Protest instructions'],[taxOffice,'Official tax statement']];
  if (state.mode === 'live') official.unshift([state.parcel.recordUrl || countySearch,'County property details']);
  const sourceList = element('ul');
  for (const [url,label] of official) {
    const item = element('li');
    item.append(link(label+' ↗',url));
    sourceList.append(item);
  }
  sources.append(sourceList);
  section.append(disclosure('Official records and filing',sources));
  section.append(group(button('Back to property',renderRecord,'text-button'),button('Start over',backToLookup,'text-button')));
  results.replaceChildren(section);
  refreshStatus();
  focusSection(section.querySelector('h1'));
}

year.value = String(defaultReviewYear);
lookup.addEventListener('submit',search);
lookup.addEventListener('input',() => { address.setCustomValidity(''); reset(); });
year.addEventListener('input',reset);
document.querySelector('#demo-button').addEventListener('click', () => startParcel(demoHome,'demo',defaultReviewYear));
document.querySelector('#manual-button').addEventListener('click',startManual);
markStep(1);

loadSources().then(sources => {
  const container = document.querySelector('#sources');
  if (!container || !Array.isArray(sources) || sources.length === 0) return;
  const entries = sources.map(source => {
    const row = element('div','','source-link');
    row.append(link(source.label+' ↗',source.url));
    return row;
  });
  container.replaceChildren(...entries);
}).catch(() => { /* The page already contains working official links. */ });

let printDisclosures = [];
window.addEventListener('beforeprint', () => {
  printDisclosures = Array.from(results.querySelectorAll('details:not([open])'));
  for (const section of printDisclosures) section.open = true;
});
window.addEventListener('afterprint', () => {
  for (const section of printDisclosures) section.open = false;
  printDisclosures = [];
});

function updateSeason() {
  const selected = Number(year.value);
  const {filing} = buildProtestTimeline({year:selected});
  document.querySelector('.season').hidden = !filing || filing.passed;
  if (!filing) return;
  document.querySelector('#season-title').textContent = 'Your '+selected+' timeline';
  document.querySelector('#season-date').textContent = filing.label.replace(', '+selected,'');
}
document.querySelector('#calendar').addEventListener('click',()=>{
  const data = calendarFor({year:Number(year.value)});
  if (data) download(new Blob([data],{type:'text/calendar;charset=utf-8'}),'LoPro-'+year.value+'.ics');
});
year.addEventListener('input',updateSeason);
updateSeason();

// Resolve a public ID with county GIS. Fragments are excluded from the HTTP request.
// Visiting a link never opts the visitor into local persistence.
const propertyLink = /^#property=([1-9]\d{0,11})(?:&view=(map|greenbelt))?$/.exec(location.hash);
const linkedId = propertyLink?.[1];
let openMap = propertyLink?.[2];
if (linkedId) {
  history.replaceState(null,'',location.pathname+location.search);
  address.value = linkedId;
  lookup.requestSubmit();
} else {
  offerSavedHome(true);
}
