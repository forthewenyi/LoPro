// A what-if scenario for one snapshot. The entered rate is dollars per $100.
// The tax change assumes the full modeled appraised reduction is taxable at
// that rate. Parcel-specific exemptions, district membership and tax ceilings
// belong in the separate statement-based calculator.
function unavailable(reason) {
  return {
    available: false, reason,
    proposedMarket: null, proposedAppraised: null, marketReduction: null,
    appraisedReduction: null, savings: null, thresholdReduction: null, thresholdPercent: null,
  };
}

function moneyCents(dollars) {
  if (!Number.isFinite(dollars) || dollars < 0) return null;
  const cents = dollars * 100;
  const rounded = Math.round(cents + Number.EPSILON * cents);
  return Number.isSafeInteger(rounded) ? rounded : null;
}

export function previewSavings(input = {}) {
  const {marketValue, appraisedValue, reductionPercent, ratePer100} = input ?? {};
  const marketCents = moneyCents(marketValue);
  const appraisedCents = moneyCents(appraisedValue);
  if (marketCents === null || appraisedCents === null) {
    return unavailable('Both market and appraised values are needed for this preview.');
  }
  if (appraisedCents > marketCents) {
    return unavailable('Check the values. Appraised value exceeds market value.');
  }
  if (!Number.isFinite(reductionPercent) || reductionPercent < 0 || reductionPercent > 100) {
    return unavailable('Enter a market-value reduction between 0% and 100%.');
  }
  if (!Number.isFinite(ratePer100) || ratePer100 < 0) {
    return unavailable('Enter a nonnegative tax rate in dollars per $100.');
  }

  const marketReductionCents = Math.round(marketCents * (reductionPercent / 100));
  const proposedMarketCents = marketCents - marketReductionCents;
  const proposedAppraisedCents = Math.min(appraisedCents, proposedMarketCents);
  const appraisedReductionCents = appraisedCents - proposedAppraisedCents;
  const savingsCents = moneyCents(appraisedReductionCents / 100 * (ratePer100 / 100));
  if (savingsCents === null) return unavailable('Check the amounts and rate. The estimate exceeds the calculation range.');

  // A market reduction must exceed this gap to lower appraised value.
  const gapCents = marketCents - appraisedCents;
  return {
    available: true,
    proposedMarket: proposedMarketCents / 100,
    proposedAppraised: proposedAppraisedCents / 100,
    marketReduction: marketReductionCents / 100,
    appraisedReduction: appraisedReductionCents / 100,
    savings: savingsCents / 100,
    thresholdReduction: gapCents / 100,
    thresholdPercent: marketCents > 0 ? 100 * gapCents / marketCents : null,
  };
}
