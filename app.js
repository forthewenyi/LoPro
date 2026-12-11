import { searchParcels, findComparables } from './parcel.js?v=3';
import { parseAddressInput } from './address-input.js';
import { previewSavings } from './savings-preview.js';
import { resolveDistrictRates, districtRateSource } from './tax-districts.js';
import { assessReview, estimateTaxSavings } from './review.js';
import { loadSources } from './sources.js';
import { austinRateRows, buildAustinScenario, rateSource } from './austin-rates.js?v=2';
import { loadAustinRates } from './hosted-rates.js';

const lookup = document.querySelector('#lookup-form');
const panel = document.querySelector('#lookup-panel');
const results = document.querySelector('#results');
const address = document.querySelector('#address');
const zip = document.querySelector('#zip');
const year = document.querySelector('#year');
const currency = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const countySearch = 'https://traviscad.org/propertysearch';
const countyProtests = 'https://traviscad.org/protests';
const countyExemptions = 'https://traviscad.org/homesteadexemptions';
const evidenceGuide = 'https://comptroller.texas.gov/taxes/property-tax/docs/96-1425.pdf#page=36';
const taxOffice = 'https://tax-office.traviscountytx.gov/properties/taxes/account-search';
let generation = 0;
let state;
let hostedDistricts;

// A late response becomes available for the next preset click. Never replace edited rows.
loadAustinRates().then(rows => {
  if (rows) hostedDistricts = rows;
}).catch(() => { /* The official 2026 snapshot is bundled with the app. */ });

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  if (text !== '') node.textContent = text;
  if (className) node.className = className;
  return node;
}

function link(label, url, className = '') {
  const node = element('a', label, className);
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return element('span', label);
    node.href = parsed.href;
  } catch {
    return element('span', label);
  }
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
  return node;
}

function button(label, handler, className = 'button secondary') {
  const node = element('button', label, className);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}

function group(...nodes) {
  const row = element('div', '', 'actions');
  row.append(...nodes);
  return row;
}

function amount(value) {
  return typeof value === 'number' && Number.isFinite(value) ? currency.format(value) : 'Unavailable';
}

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
  for (const li of document.querySelectorAll('#step-list [data-step]')) {
    const index = Number(li.dataset.step);
    if (index === step) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
    li.classList.toggle('complete', index < step);
  }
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
}

function backToLookup() {
  reset();
  address.focus();
  panel.scrollIntoView({block: 'start', behavior: 'instant'});
}

function newInput(taxYear, sample = false) {
  return {
    year: taxYear, homestead: sample ? 'confirmed' : 'unknown', ownerOccupies: sample,
    noticeMarket: sample ? 420000 : null, noticeCapped: sample ? 380000 : null,
    requestedValue: sample ? 370000 : null, issue: sample ? 'record' : '',
    evidence: sample ? 'The fictional 2026 notice lists 2,200 sq ft. The sample floor plan dated January 2026 shows 2,050 sq ft of living area.' : '',
    deadline: '',
  };
}

const demoHome = {
  id: 'DEMO-1', address: '101 Example Lane', zip: '', subdivision: 'Example Grove',
  subdivisionCode: 'DEMO', acres: 0.18, improvementYear: 2018, marketValue: 420000, appraisedValue: 380000,
};
const demoNeighbors = [
  {id:'DEMO-2',address:'105 Example Lane',subdivision:'Example Grove',acres:0.18,improvementYear:2018,marketValue:410000},
  {id:'DEMO-3',address:'109 Example Lane',subdivision:'Example Grove',acres:0.19,improvementYear:2019,marketValue:430000},
];

function startParcel(parcel, mode, taxYear) {
  generation += 1;
  const ticket = generation;
  state = {
    mode, year: taxYear, parcel, foundAt: new Date(), leads: mode === 'demo' ? demoNeighbors : [],
    leadStatus: mode === 'live' ? 'loading' : 'done', inputs: newInput(taxYear, mode === 'demo'),
    statement: null, stage: 'record', savings: newScenario(taxYear, mode === 'demo'),
    preview: initialPreview(parcel, taxYear), datedEvidence: {status:'loading'},
  };
  renderRecord();
  if (mode !== 'live') return;
  import('./dated-evidence.js').then(module => module.readDatedEvidence(parcel)).then(data => {
    if (ticket !== generation) return;
    const isMatched = data?.status === 'verified' && String(data.subject?.id) === String(parcel.id) && Number.isInteger(Number(data.year));
    state.datedEvidence = isMatched ? data : {
      status:'unavailable', reason:data?.status === 'unavailable' ? data.reason : '',
    };
    updateDatedEvidence();
  }).catch(() => {
    if (ticket !== generation) return;
    state.datedEvidence = {status:'unavailable'};
    updateDatedEvidence();
  });
  findComparables(parcel).then(leads => {
    if (ticket !== generation) return;
    state.leads = leads;
    state.leadStatus = 'done';
    updateLeads();
  }).catch(() => {
    if (ticket !== generation) return;
    state.leadStatus = 'error';
    updateLeads();
  });
}

function startManual() {
  if (!year.reportValidity()) return;
  const typed = parseAddressInput(address.value, zip.value);
  startParcel({
    id:'', address: typed.address || 'Homeowner-entered property', zip:typed.conflict ? '' : typed.zip,
    subdivision:'', acres:null, improvementYear:null, marketValue:null, appraisedValue:null,
  }, 'manual', Number(year.value));
}

function manualActions() {
  return group(button('Enter from my notice', startManual), link('Open district property search ↗', countySearch));
}

async function search(event) {
  event.preventDefault();
  const typed = parseAddressInput(address.value,zip.value);
  zip.setCustomValidity(typed.conflict ? 'The two ZIP codes differ. Check the address and ZIP code.' :
    !typed.zip ? 'Enter the ZIP code here or include it in the address.' : '');
  if (!lookup.reportValidity()) return;
  reset();
  const ticket = generation;
  const taxYear = Number(year.value);
  results.setAttribute('aria-busy', 'true');
  results.replaceChildren(message('Searching county records…', 'Matching the street address and ZIP with the Travis County parcel service.'));
  try {
    const parcels = await searchParcels(typed.address,typed.zip);
    if (ticket !== generation) return;
    results.removeAttribute('aria-busy');
    if (!parcels.length) {
      results.replaceChildren(message('No matching property found', 'Check the house number, street direction and ZIP, or use the property ID on your notice.'), manualActions());
      return;
    }
    if (parcels.length === 1 && (!/\b(?:UNIT|APT|STE|BLDG)\b|#/i.test(parcels[0].address) ||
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

function showLead(target) {
  target.replaceChildren(element('h3', 'Comparable homes to check'));
  if (state.leadStatus === 'loading') {
    target.append(element('p', 'Looking for similar parcels in this subdivision…', 'muted'));
    return;
  }
  if (!state.leads.length) {
    const explanation = state.mode === 'manual' ? 'No county parcel was confirmed. Use the district search to find comparable homes.' :
      state.leadStatus === 'error' ? 'The county comparison lookup is unavailable. Try the official district search.' :
      'The county data did not return a sufficiently similar parcel in this subdivision.';
    target.append(element('p', explanation, 'muted'), link('Search appraisal records ↗', countySearch));
    return;
  }
  target.append(element('p', 'These are appraisal leads. A matching parcel does not verify a sale or predict a protest outcome. Compare the same tax year, value field, living area and condition.', 'muted'));
  for (const lead of state.leads.slice(0,3)) {
    const row = element('div', '', 'notice');
    row.append(element('strong', lead.address));
    const fields = [lead.subdivision, acreageLabel(lead),
      lead.improvementYear != null && 'First improvement ' + lead.improvementYear].filter(Boolean);
    if (fields.length) row.append(element('p', fields.join(' · ')));
    if (lead.marketValue != null) row.append(element('p', 'Snapshot market value ' + amount(lead.marketValue) + ' · year unverified', 'muted'));
    if (state.mode === 'live') row.append(link('Open district record ↗', lead.recordUrl || countySearch));
    target.append(row);
  }
}

function updateLeads() {
  const target = results.querySelector('[data-lead-list]');
  if (target) showLead(target);
}

function leadSection() {
  const block = element('section');
  block.dataset.leadList = '';
  showLead(block);
  return block;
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

function sameLotCheck(evidence) {
  const subject = evidence.subject;
  const knownLandValue = record => Number.isFinite(record.landValue) && record.landValue >= 0;
  if (!Number.isFinite(subject.lotSqFt) || subject.lotSqFt <= 0 || !knownLandValue(subject)) return null;
  const matches = datedRecords(evidence).filter(home => home.lotSqFt === subject.lotSqFt && knownLandValue(home));
  if (!matches.length) return null;
  return {
    own: 'The county values your ' + areaLabel(subject.lotSqFt) + ' lot at ' + amount(subject.landValue) +
      '. These matched homes have the same recorded lot size.',
    comparisons: matches.map(home => {
      const delta = home.landValue - subject.landValue;
      const difference = delta === 0 ? 'equal to yours' : amount(Math.abs(delta)) + (delta > 0 ? ' higher than yours' : ' lower than yours');
      return (home.address || 'Property ' + home.id) + ' · ' + amount(home.landValue) + ' land value, ' + difference + '.';
    }),
    next: 'Check the county land records for site differences such as frontage, slope, access and condition before proposing any reduction.',
  };
}

function upcomingNoticeText(evidence) {
  const targetYear = Math.max(Number(evidence.year) + 1, state.year);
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
  const lotCheck = sameLotCheck(evidence);
  if (lotCheck) {
    const list = element('ul');
    for (const finding of lotCheck.comparisons) list.append(element('li',finding));
    target.append(element('h4','Land values on equal-size lots'),element('p',lotCheck.own),list,element('p',lotCheck.next,'muted'));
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

function updateDatedEvidence() {
  const current = results.querySelector('[data-dated-evidence]');
  if (current) showDatedEvidence(current);
}

function renderRecord() {
  state.stage = 'record';
  markStep(2);
  const card = element('section', '', 'card');
  card.append(identity());
  if (state.mode === 'live') card.append(datedSection());
  card.append(recordSavings(true),
    group(button(state.mode === 'demo' ? 'Review annual savings' : 'Refine estimate with my tax statement',renderForm,'button'),
      button('Change property',backToLookup)));
  if (state.mode === 'manual') {
    card.append(message('Manual review', 'Enter the year and the values exactly as they appear on your dated appraisal notice. This property has no confirmed county match.'));
  } else {
    card.append(element('h3', 'County snapshot'), element('p', state.mode === 'demo' ?
      'Fictional numbers for a walkthrough. This example uses a 2026 notice.' :
      'Retrieved ' + dateLabel(state.foundAt) + '. The parcel service does not identify the appraisal year.', 'muted'),
      metrics(state.mode === 'demo' ?
        [['Market value', amount(state.parcel.marketValue)], ['Appraised value', amount(state.parcel.appraisedValue)]] :
        [['Market value', amount(state.parcel.marketValue)], ['Assessed value before exemptions', amount(state.parcel.assessedValue)]]));
    const facts = [acreageLabel(state.parcel),
      state.parcel.improvementYear != null && 'First improvement ' + state.parcel.improvementYear].filter(Boolean);
    if (facts.length) card.append(element('p', facts.join(' · '), 'muted'));
    if (state.mode === 'live') card.append(link('Open district property record ↗', state.parcel.recordUrl || countySearch));
  }
  if (state.mode === 'live') {
    card.append(sectionTitle('What could lower your bill?',
      'Start with your notice. Check the living area against your floor plan, verify your homestead exemption and compare similar homes below. Use a documented difference to choose the value to test.'),
      link('Check homestead eligibility ↗',countyExemptions));
  }
  card.append(leadSection());
  results.replaceChildren(card);
  focusSection(card.querySelector('h2'));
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
    upcomingYear: referenceYear + 1, rateYear: sample ? 2026 : null, ceilingApplies: sample ? false : null, confirmedInputs: sample,
    units: sample ? [
      {name:'Example City', ratePer100:0.4, baselineTaxable:300000, scenarioTaxable:290000},
      {name:'Example School District', ratePer100:1, baselineTaxable:200000, scenarioTaxable:190000},
    ] : [{name:'', ratePer100:null, baselineTaxable:null, scenarioTaxable:null}],
  };
}

function initialPreview(parcel, taxYear) {
  const coverage = resolveDistrictRates(parcel.entityCodes || []);
  const districts = coverage.districts;
  // Every lookup is inside Travis County. Without a verified district list,
  // show only the county component and identify that scope beside the amount.
  const rateRows = districts.length ? districts : austinRateRows().filter(row => row.name === 'Travis County');
  const useReference = taxYear >= 2026;
  return {
    marketValue: parcel.marketValue > 0 ? parcel.marketValue : null,
    appraisedValue: parcel.marketValue > 0 && Number.isFinite(parcel.assessedValue) ? parcel.assessedValue : null,
    reductionPercent: 5,
    ratePer100: useReference ? Number(rateRows.reduce((sum,row) => sum + row.ratePer100,0).toFixed(6)) : null,
    rateRows, complete: coverage.complete, unknownCodes: coverage.unknownCodes, customRate: false,
    valueSource: parcel.id ? 'county' : 'manual',
    exemptRecord: /^EX(?:$|-)/i.test(parcel.landCode || '') || /\b(?:TOTALLY|FULLY) EXEMPT\b/i.test(parcel.landType || ''),
  };
}

function calculatePreview(q) {
  if (q.exemptRecord && q.valueSource === 'county') {
    return {available:false, reason:'The county classifies this parcel as exempt. Check its tax statement before modeling a reduction.'};
  }
  return previewSavings(q);
}

function previewRateLabel(q) {
  if (q.customRate) return 'Your statement rate';
  if (!q.complete && q.rateRows.length === 1 && q.rateRows[0].name === 'Travis County') return 'Travis County portion only';
  return q.complete ? 'Matched taxing units' : 'Matched taxing units only';
}

function previewDescription(q, estimate) {
  if (!estimate.available) return estimate.reason;
  if (q.appraisedValue === 0) return 'The assessed value is already $0. A lower market value alone would leave this estimate at $0.';
  if (estimate.appraisedReduction === 0 && estimate.thresholdReduction > 0) {
    return 'The market value would have to fall below ' + amount(q.appraisedValue) +
      ' before this change could lower your assessed value.';
  }
  return 'At ' + q.reductionPercent + '% lower, market value would be ' + amount(estimate.proposedMarket) +
    '. The assessed value would fall by ' + amount(estimate.appraisedReduction) + '.';
}

function whatIfPanel(editable) {
  const q = state.preview;
  const area = element('section','','savings-panel quick-estimate');
  const title = element('h3','What-if annual tax savings');
  const headline = element('div');
  headline.setAttribute('aria-live','polite');
  const update = () => {
    const estimate = calculatePreview(q);
    const scope = previewRateLabel(q) + (q.customRate || q.ratePer100 === null ? '' : ' · 2026 rates');
    const context = element('p','If market value were ' + (q.reductionPercent ?? '…') + '% lower · ' + scope,'quick-context');
    const needed = q.exemptRecord && q.valueSource === 'county' ? 'Check the parcel exemption' :
      q.marketValue === null || q.appraisedValue === null ? 'Enter the values from your notice' :
      q.ratePer100 === null ? 'Enter your statement rate' : 'Check your inputs';
    headline.replaceChildren(context,
      element('p',estimate.available ? amount(estimate.savings) : needed,estimate.available ? 'savings-number' : 'savings-pending'),
      element('p',previewDescription(q, estimate)));
  };
  area.append(title,headline);
  const assumptions = element('p','This what-if assumes the full assessed-value change is taxable. Exemptions and tax ceilings can reduce the savings.','muted quick-note');
  if (editable) {
    const reduction = control('Try a market value reduction (%)','previewReduction','number',q.reductionPercent,
      {min:0,max:100,step:'any',inputmode:'decimal'});
    reduction.classList.add('percent-field');
    const input = reduction.querySelector('input');
    input.addEventListener('input',() => {
      q.reductionPercent = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null;
      update();
    });
    area.append(reduction);
  }
  area.append(assumptions);
  const details = element('details');
  details.append(element('summary',editable ? 'Check values and tax rate' : 'Values and tax rate'));
  const provenance = element('p');
  const showSource = () => {
    provenance.textContent = q.valueSource === 'county' ?
      'Values come from the county snapshot, which has no appraisal year. Check them against your dated notice.' :
      q.valueSource === 'notice' ? 'Values come from the dated notice you entered for ' + state.year + '.' :
      'Use the market value and assessed value before exemptions from the same notice.';
  };
  showSource();
  details.append(provenance);
  if (editable) {
    const fields = element('div','','grid-2');
    const addField = (label, key, name, step) => {
      const field = control(label,name,'number',q[key],{min:0,step,inputmode:'decimal'});
      const input = field.querySelector('input');
      input.addEventListener('input',() => {
        q[key] = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null;
        if (key === 'ratePer100') q.customRate = true;
        else { q.valueSource = 'manual'; showSource(); }
        update();
      });
      fields.append(field);
    };
    addField('Market value ($)','marketValue','previewMarket','0.01');
    addField('Assessed value before exemptions ($)','appraisedValue','previewAssessed','0.01');
    addField('Tax rate per $100','ratePer100','previewRate','any');
    details.append(fields);
    details.open = !calculatePreview(q).available;
  } else {
    details.open = true;
    details.append(element('p','Market value ' + amount(q.marketValue) + ' · Assessed value ' + amount(q.appraisedValue) +
      ' · Tax rate ' + (q.ratePer100 ?? 'unknown') + ' per $100.'));
  }
  if (state.year >= 2026) {
    const names = q.rateRows.map(row => row.name).join(', ');
    details.append(element('p','2026 rate reference: ' + names + '.' +
      (q.unknownCodes.length ? ' Additional parcel codes without a modeled rate: ' + q.unknownCodes.join(', ') + '.' : '') +
      (!q.complete ? ' Use the combined rate from your statement to include all your taxing units.' : '') +
      ' Check the effective rate year when projecting a future bill.'),link('Official tax rates ↗',districtRateSource));
  } else {
    details.append(element('p','Use the combined rate on your ' + state.year + ' statement. The built-in rate table is for 2026.'));
  }
  area.append(details);
  update();
  return area;
}

function recordSavings(editable) {
  if (state.mode === 'demo' || estimateTaxSavings(state.savings).available) return savingsPanel(state.savings);
  if (state.mode !== 'live') return whatIfPanel(editable);
  const disclosure = element('details','','what-if-disclosure');
  disclosure.append(element('summary','Explore a hypothetical tax change'),whatIfPanel(editable));
  if (editable) disclosure.addEventListener('toggle',() => { if (disclosure.open && disclosure.isConnected && state) state.preview.whatIfUsed = true; });
  else if (!state.preview.whatIfUsed) disclosure.classList.add('no-print');
  return disclosure;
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
  const preview = element('div');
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
    preview.replaceChildren(savingsPanel(state.savings));
  }
  block.append(preview, sectionTitle('Build your tax scenario','Use every taxing unit on your statement. Baseline and scenario values are taxable amounts after that unit’s exemptions.'),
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
  if (state.mode === 'live') form.append(datedSection());
  if (state.mode !== 'demo' && (state.mode !== 'live' || state.preview.whatIfUsed) && !estimateTaxSavings(state.savings).available) {
    const q = state.preview;
    const preview = calculatePreview(q);
    if (preview.available) {
      form.append(element('p','Your ' + q.reductionPercent + '% what-if: ' + amount(preview.savings) +
        ' per year before exemptions and tax ceilings (' + previewRateLabel(q) + '). Refine it below with your statement.','muted'));
    }
  }
  form.append(scenario, sectionTitle('Annual appraisal review', 'Use the notice or statement for ' + state.year + '. Leave figures blank if you cannot verify them.'));
  form.append(
    control('Homestead exemption on your dated record','homestead','select',inputs.homestead,{choices:homesteadOptions}),
    tick('I own this home and occupy it as my primary residence.','ownerOccupies',inputs.ownerOccupies),
  );
  const amounts = element('div','','grid-2');
  amounts.append(
    control('Market value on notice ($)','noticeMarket','number',inputs.noticeMarket,moneyField),
    control('Net appraised value before exemptions ($)','noticeCapped','number',inputs.noticeCapped,moneyField),
    control('Value you can support, if known ($)','requestedValue','number',inputs.requestedValue,moneyField),
    control('Deadline printed on notice (optional)','deadline','date',inputs.deadline),
  );
  form.append(amounts, control('Reason to review','issue','select',inputs.issue,{choices:issueOptions}),
    control('Supporting document and specific fact','evidence','textarea',inputs.evidence,{
      rows:3,maxlength:3000,placeholder:'Example: my dated floor plan shows a different living area than the appraisal notice.',
    }));
  const checklist = element('div');
  checklist.append(evidenceChecklist(inputs.issue));
  form.elements.issue.addEventListener('change',event => checklist.replaceChildren(evidenceChecklist(event.target.value)));
  form.append(checklist);
  const submit = element('button','Generate annual summary','button');
  submit.type = 'submit';
  form.append(group(submit,button('Back to property', () => { captureInputs(); renderRecord(); })));
  function captureInputs() {
    const previous = state.inputs;
    state.inputs = {
      year:state.year,homestead:form.elements.homestead.value,ownerOccupies:form.elements.ownerOccupies.checked,
      noticeMarket:numberFrom(form,'noticeMarket'),noticeCapped:numberFrom(form,'noticeCapped'),requestedValue:numberFrom(form,'requestedValue'),
      issue:form.elements.issue.value,evidence:form.elements.evidence.value.trim(),deadline:form.elements.deadline.value,
    };
    const current = state.inputs;
    if (state.mode !== 'demo' && current.noticeMarket != null && current.noticeCapped != null &&
        (current.noticeMarket !== previous.noticeMarket || current.noticeCapped !== previous.noticeCapped)) {
      state.preview.marketValue = current.noticeMarket;
      state.preview.appraisedValue = current.noticeCapped;
      state.preview.valueSource = 'notice';
    }
    const nextStatement = assessReview(state.inputs).statement;
    if (state.generatedStatement !== nextStatement) state.statement = null;
    state.generatedStatement = nextStatement;
  }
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
    'LoPro annual property tax review · ' + state.year, state.parcel.address,
    state.mode === 'demo' ? 'FICTIONAL EXAMPLE' : state.mode === 'manual' ? 'Homeowner-entered property' : 'County property ID ' + state.parcel.id,
  ];
  if (state.mode === 'live') {
    const dated = state.datedEvidence;
    if (dated.status === 'verified') {
      const record = dated.subject;
      lines.push(dated.year+' dated appraisal: '+areaLabel(record.area)+', market '+amount(record.market)+', appraised '+amount(record.appraised)+'.',
        dated.reason, comparisonFinding(dated), upcomingNoticeText(dated));
      for (const comp of datedRecords(dated)) lines.push([comp.address,'ID '+comp.id,areaLabel(comp.area),'Market '+amount(comp.market),'Appraised '+amount(comp.appraised)].join(' · '));
      const lotCheck = sameLotCheck(dated);
      if (lotCheck) lines.push('Land values on equal-size lots',lotCheck.own,...lotCheck.comparisons,lotCheck.next);
      if (dated.sourceUrl) lines.push('Dated appraisal source: '+dated.sourceUrl);
    } else lines.push('Dated appraisal evidence: '+(dated.status === 'loading' ? 'Lookup in progress' : 'Unavailable')+'.');
  }
  if (estimate.available || state.mode === 'demo') {
    lines.push('Statement-based annual tax savings: ' + (estimate.available ? amount(estimate.savings) : 'Estimate pending'),
      estimate.annualLabel, estimate.reason);
    if (estimate.available) lines.push('Baseline annual tax: '+amount(estimate.baseline),'After the change: '+amount(estimate.scenario));
  } else if (state.mode !== 'live' || state.preview.whatIfUsed) {
    const q = state.preview;
    const preview = calculatePreview(q);
    lines.push('What-if annual savings: ' + (preview.available ? amount(preview.savings) : 'More information needed'),
      'Modeled market-value reduction: ' + (q.reductionPercent ?? 'unknown') + '%. ' + previewRateLabel(q) +
      ' at ' + (q.ratePer100 ?? 'unknown') + ' per $100' + (q.customRate || q.ratePer100 == null ? '.' : ' (2026 rates).'),
      'Market value ' + amount(q.marketValue) + ' and assessed value ' + amount(q.appraisedValue) + '.',
      previewDescription(q,preview),'Assumes the full assessed-value change is taxable. Exemptions and ceilings can reduce the savings.');
  }
  lines.push(findings.action,findings.reason,findings.nextStep,findings.impact);
  lines.push('Review-year notice market value: '+amount(state.inputs.noticeMarket),
    'Review-year net appraised value: '+amount(state.inputs.noticeCapped));
  if (estimate.available) {
    for (const unit of state.savings.units) {
      lines.push(unit.name+': '+unit.ratePer100+' per $100, taxable value '+amount(unit.baselineTaxable)+' → '+amount(unit.scenarioTaxable));
    }
  }
  if (acreageLabel(state.parcel)) lines.push(acreageLabel(state.parcel));
  if (state.mode === 'live') lines.push('County record: '+(state.parcel.recordUrl || countySearch));
  if (state.leads.length) {
    lines.push('Comparison leads requiring verification:');
    for (const lead of state.leads) lines.push([lead.address,acreageLabel(lead),lead.recordUrl].filter(Boolean).join(' · '));
  }
  if (state.inputs.evidence) lines.push('Homeowner evidence: '+state.inputs.evidence);
  lines.push('Evidence checklist:', ...checklistItems(state.inputs.issue));
  if (state.statement != null) lines.push(state.statement);
  if (state.inputs.deadline) lines.push('Deadline from homeowner’s notice: '+state.inputs.deadline);
  lines.push('Official filing instructions: '+countyProtests);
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
  section.append(identity(),heading('Annual review summary','Prepared ' + dateLabel(new Date()) + ' for tax year ' + state.year + '.'));
  if (state.mode === 'live') section.append(datedSection());
  section.append(recordSavings(false));
  const decision = element('section','','notice');
  decision.append(element('h3',findings.action),element('p',findings.reason),
    element('p',findings.nextStep),element('p',findings.impact,'muted'));
  section.append(decision);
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
  section.append(facts,evidenceChecklist(state.inputs.issue),leadSection());
  if (findings.statement) {
    const statement = state.statement ?? findings.statement;
    state.statement = statement;
    const editor = control('Editable protest statement','statement','textarea',statement,{rows:5});
    editor.classList.add('screen-only');
    const printText = element('p',statement,'print-only');
    const copyStatus = element('span','','no-print');
    copyStatus.setAttribute('role','status');
    editor.addEventListener('input',e => {state.statement=e.target.value; printText.textContent=state.statement;});
    const statementBlock = sectionTitle('Statement for your review','Check every fact against your supporting documents before submitting.');
    statementBlock.append(editor, printText, group(button('Copy statement',() => copyText(state.statement,copyStatus))),copyStatus);
    section.append(statementBlock);
  }
  const sources = sectionTitle('Official records and filing');
  const official = [[countyExemptions,'Homestead eligibility'],[countyProtests,'Protest instructions'],[taxOffice,'Official tax statement']];
  if (state.mode === 'live') official.unshift([state.parcel.recordUrl || countySearch,'County property details']);
  const sourceList = element('ul');
  for (const [url,label] of official) {
    const item = element('li');
    item.append(link(label+' ↗',url),element('small',url,'print-only'));
    sourceList.append(item);
  }
  sources.append(sourceList);
  section.append(sources);
  const feedback = element('div','','no-print');
  feedback.setAttribute('role','status');
  section.append(group(button('Print / Save PDF', () => window.print(), 'button'),
    button('Copy summary', () => copyText(summaryText(),feedback)),button('Edit annual review',renderForm),button('Start over',backToLookup,'button tertiary')),feedback);
  results.replaceChildren(section);
  focusSection(section.querySelector('h2'));
}

year.value = String(new Date().getFullYear());
lookup.addEventListener('submit',search);
lookup.addEventListener('input',() => { zip.setCustomValidity(''); reset(); });
document.querySelector('#demo-button').addEventListener('click', () => startParcel(demoHome,'demo',2026));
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
