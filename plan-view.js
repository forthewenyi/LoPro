import { button, element, link, amount, download } from './ui.js?v=2';
import { buildProtestTimeline } from './protest-timeline.js?v=2';
import { calendarFor } from './reminders.js';
import { modelAnnualSavings } from './annual-plan.js';
import { estimateTaxSavings } from './review.js';
import { rateSource } from './austin-rates.js?v=2';

function estimateFor(state, rates) {
  const statement = estimateTaxSavings(state.savings);
  if (statement.available) return {
    ...statement, basis:'statement', year:state.savings.upcomingYear,
    note:state.mode === 'demo' ? 'Illustrative statement amounts.' : 'Based on the taxable values you entered.',
  };
  if (state.mode !== 'live') return { reason:'Use the statement calculator in notice details.' };
  if (state.caseEvidence.status === 'loading') return { loading:true, reason:'Checking appraisals, exemptions and taxing units…' };
  const roll = state.caseEvidence.rows[0];
  const plan = modelAnnualSavings({
    parcel:state.parcel, inputs:state.inputs, roll, reduction:state.reduction,
    ceilingApplies:state.savings.ceilingApplies, rates,
  });
  if (!plan.available) return plan;
  const difference = amount(plan.difference);
  function requestedNote() {
    return plan.difference ? 'Assumes TCAD accepts your requested reduction of '+difference+'.' : 'Your proposed value does not reduce the noticed market value.';
  }
  const notes = {
    land:'This assumes TCAD reduces your market value by '+difference+', matching the land value gap with '+roll.lowerTierCount+
      (roll.lowerTierCount === 1 ? ' other lot.' : ' other lots.'),
    notice:requestedNote(),
    custom:'If your market value falls by '+difference+'.',
    example:'Example with a '+difference+' reduction in market value.',
  };
  const basis = plan.fromNotice ? 'Uses your '+state.year+' notice values.' :
    plan.projected ? 'Assumes the '+roll.year+' market value stays flat.' : 'Uses the '+roll.year+' appraisal roll.';
  plan.note = notes[plan.basis];
  if (plan.basis==='land' && state.pattern?.distinctGroups) {
    plan.note = 'Only if TCAD lowers market value by '+difference+'. The lower-valued lots do not border the same park. Savings could be $0.';
  }
  plan.explanation = basis+' Uses 2026 rates, '+(plan.homestead ? 'a standard homestead exemption' : 'no exemptions')+
    ', no tax ceilings and no new improvements.'+(plan.projected && plan.homestead && !plan.fromNotice ?
    ' The model caps net appraised value at 110% of the prior assessment.' : '')+
    ' Check every district on your statement. Final rates and values can change.';
  plan.year = state.year;
  return plan;
}

export function planText(state,rates) {
  const plan = estimateFor(state,rates);
  if (!plan.available || plan.basis === 'statement') return [];
  return ['Illustrative '+plan.year+' annual savings of '+amount(plan.savings)+'. '+plan.note,
    plan.explanation, 'Estimated bill '+amount(plan.baseline)+' → '+amount(plan.scenario)+'. The reduction is hypothetical and is excluded from your filing worksheet.',
    'Rate source: '+rateSource];
}

function breakdown(state, plan, adjust) {
  const details = element('details','','model-details');
  details.append(element('summary','How we estimated this'),element('p',plan.explanation));
  const values = element('dl','','model-values');
  for (const [name,before,after] of [
    ['Market value',plan.market,plan.market-plan.difference],
    ['After any cap',plan.net,plan.after],
    ['Estimated bill',plan.baseline,plan.scenario],
  ]) {
    const row = element('div');
    row.append(element('dt',name),element('dd',amount(before)+' → '+amount(after)));
    values.append(row);
  }
  details.append(values,element('p',plan.units.map(u=>u.name+' '+u.ratePer100.toFixed(6)+'%').join(' · ')),
    link('2026 tax rates and exemptions ↗',rateSource));
  const form = element('form','','adjust-model no-print');
  const label = element('label','Try a different reduction ($)');
  const input = document.createElement('input');
  Object.assign(input,{type:'number',min:'0',max:String(plan.market),required:true,step:'0.01',value:String(plan.difference)});
  label.append(input);
  const apply = element('button','Recalculate','button secondary');
  form.append(label,apply);
  form.addEventListener('submit',e=>{e.preventDefault();adjust(input.valueAsNumber);});
  if (state.reduction != null) form.append(button('Reset scenario',()=>adjust(null),'text-button'));
  details.append(form,element('p','This scenario never fills in your opinion of value on the filing worksheet.','muted'));
  return details;
}

export function showPlan(target, state, rates, onAdjust) {
  const plan = estimateFor(state,rates);
  const { filing } = buildProtestTimeline(state.inputs);
  const grid = element('div','','annual-grid');
  const savings = element('section','','annual-savings');
  const due = element('section','','annual-due');
  savings.append(element('h2',(plan.year || state.year)+' · '+(plan.savings < 0 ? 'Estimated increase' : plan.basis === 'land' ? 'What-if savings' : 'Possible annual savings'),'metric-label'),
    element('p',plan.available ? amount(Math.abs(plan.savings)) : plan.loading ? 'Checking…' : 'Needs details','metric-value'),
    element('p',plan.available ? plan.note : plan.reason,'metric-note'));
  if (plan.available && plan.basis !== 'statement') {
    if (plan.market > plan.net && plan.after === plan.net && plan.difference > 0) {
      savings.append(element('p','Your cap absorbs this reduction.','metric-note'));
    }
    savings.append(element('p','2026 rates · '+(plan.fromNotice ? 'Notice values' : state.caseEvidence.rows[0].year+' roll')+' · No ceiling assumed','metric-source'));
  }
  due.append(element('h2',filing.passed ? 'Filing date passed' : filing.status === 'From your notice' ? 'Deadline on your notice' :
    filing.status === 'Planning date' ? 'Protest planning date' : 'Calculated deadline','metric-label'),
    element('p',filing.label,'metric-value'));
  const note = filing.conflict ? 'Dates conflict. Use '+filing.reminderDate+' while you verify the deadline with TCAD.' :
    filing.passed ? 'Contact TCAD promptly about any remaining options.' :
    filing.status === 'Planning date' ? 'Check your spring notice. A later mailing date can give you more time.' :
    'Check the deadline with TCAD. File early and keep the confirmation.';
  due.append(element('p',note,'metric-note'));
  if (!filing.passed && state.mode !== 'demo') {
    due.append(button('Download calendar reminders',()=>{
      download(new Blob([calendarFor(state.inputs)],{type:'text/calendar;charset=utf-8'}),'LoPro-'+state.year+'.ics');
    },'text-button calendar-link no-print'));
  }
  grid.append(savings,due);
  const open = target.querySelector('details')?.open;
  target.replaceChildren(grid);
  if (plan.available && plan.basis !== 'statement') {
    const details = breakdown(state,plan,value => {
      state.reduction = value;
      onAdjust();
      showPlan(target,state,rates,onAdjust);
      target.querySelector('summary')?.focus();
    });
    details.open = Boolean(open);
    target.append(details);
  }
}
