import { buildAustinScenario } from './austin-rates.js?v=2';
import { resolveDistrictRates } from './tax-districts.js';
import { estimateTaxSavings } from './review.js';

// A sensitivity calculation is separate from the homeowner's opinion of value.
// Keep it out of the filing worksheet and the confirmed statement calculator.
export function modelAnnualSavings({ parcel, inputs, roll, reduction, ceilingApplies, rates }) {
  const pending = reason => ({ available: false, reason });
  if (ceilingApplies === true) return pending('Ask the tax office how your ceiling affects each district’s tax.');
  if (!roll || !roll.verification?.countyRecord || roll.id !== parcel?.id) {
    return pending('A dated assessment is needed. You can still calculate savings from your tax statement.');
  }
  const { year, noticeMarket, noticeCapped, requestedValue } = inputs;
  const projected = year === roll.year + 1;
  if (year < 2026 || !(projected || year === roll.year)) {
    return pending('The latest available roll is too far from this review year. Use the statement calculator.');
  }
  const coverage = resolveDistrictRates(parcel.entityCodes || []);
  if (!coverage.complete || !coverage.districts.some(unit => unit.name === 'Austin ISD')) {
    return pending('Some taxing units are missing or outside the Austin model. Use every unit on your tax statement.');
  }
  const homestead = inputs.homestead === 'unknown' ? roll.homesteadApplied : inputs.homestead === 'confirmed';
  if (typeof homestead !== 'boolean') return pending('Confirm your homestead status in notice details.');
  const fromNotice = noticeMarket != null;
  const market = fromNotice ? noticeMarket : roll.market;
  let baseline = noticeCapped;
  if (baseline == null) {
    if (fromNotice || !(roll.assessed > 0) || roll.assessed > roll.market ||
        homestead !== roll.homesteadApplied || (!homestead && roll.assessed !== roll.market)) {
      return pending('Add both market and net appraised values from the same notice to check the cap.');
    }
    // Assume an existing homestead, no new improvements and flat market
    // value for one year. Never extrapolate the cap over multiple years.
    baseline = projected && homestead ? Math.min(market, Math.round(roll.assessed * 1.1)) : roll.assessed;
  }
  if ((!fromNotice && noticeCapped != null) || !(market > 0) || !(baseline > 0) || baseline > market) {
    return pending('Check the market and net appraised values on your notice before estimating savings.');
  }
  const gap = roll.lowerTierCount > 0 ? roll.landValue - roll.lowerTierValue : 0;
  let basis = 'example';
  let difference = Math.min(10000, market);
  if (reduction != null) {
    difference = reduction;
    basis = 'custom';
  } else if (fromNotice && requestedValue != null) {
    difference = Math.max(0, market - requestedValue);
    basis = 'notice';
  } else if (gap > 0 && gap < market) {
    difference = gap;
    basis = 'land';
  }
  if (!Number.isFinite(difference) || difference < 0 || difference > market) {
    return pending('Use a reduction between zero and the market value.');
  }
  const after = Math.min(baseline, market - difference);
  const units = buildAustinScenario({
    baselineAppraised: baseline, scenarioAppraised: after,
    baselineHomestead: homestead, scenarioHomestead: homestead,
  }, rates).filter(unit => coverage.districts.some(d => d.name === unit.name));
  if (units.length !== coverage.districts.length) return pending('Check the district rates on your tax statement.');
  const bill = estimateTaxSavings({
    upcomingYear: year, rateYear: 2026, units, confirmedInputs: true, ceilingApplies: false,
  });
  return { ...bill, market, net: baseline, after, difference, basis, homestead, fromNotice, units, projected };
}
