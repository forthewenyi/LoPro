// Based on TCAD's notice definitions and homestead eligibility guidance:
// https://traviscad.org/protests and https://traviscad.org/homesteadexemptions
const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0
})

function noticeAmount(value) {
  return Number.isFinite(value) && value >= 0 ? value : null
}

function detail(value) {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return /^(?:none|unknown|no|yes|not sure|unsure|n\/a|no issue|no evidence|select an issue)[.!]?$/i.test(trimmed)
    ? ''
    : trimmed
}

function describeImpact(market, capped, target) {
  if (market === null || capped === null || target === null) {
    return 'Tax impact is unknown. To check whether a lower market value could change this year’s appraised value, enter the market and net appraised values from the same notice and your proposed market value.'
  }
  if (capped > market) {
    return 'Recheck the two values on the same notice. Net appraised value should be at or below market value. Use the whole-property amounts before exemptions.'
  }
  if (target >= market) {
    return 'Your proposed market value is at least as high as the noticed market value. These figures show no requested reduction.'
  }
  if (target >= capped) {
    return 'Even if TCAD accepts ' + dollars.format(target) + ', it is at or above the notice’s net appraised value of ' + dollars.format(capped) + '. With the same cap and exemptions, this market-value change alone would leave this year’s bill unchanged.'
  }
  const difference = dollars.format(capped - target)
  return 'If TCAD accepts the proposed value, the net appraised value could fall by ' + difference + ' before exemptions. To estimate the tax change, check each taxing unit’s taxable value, rates and any tax ceiling. Confirm the result on the final bill.'
}

const issueNames = new Map([
  ['record', 'the property description on my county record'],
  ['condition', 'the recorded condition of my property'],
  ['market', 'the noticed market value of my property'],
  ['equity', 'how my property was valued relative to comparable properties']
])

export function assessReview(input = {}) {
  const year = String(input.year ?? '').trim()
  const market = noticeAmount(input.noticeMarket)
  const capped = noticeAmount(input.noticeCapped)
  const target = noticeAmount(input.requestedValue)
  const issue = detail(input.issue)
  const evidence = detail(input.evidence)
  const result = {
    action: 'No supported action yet',
    reason: 'The information entered so far identifies no documented issue with the annual valuation.',
    nextStep: 'Compare the dated notice with your property record. Check the living area, improvements and condition, and keep the final tax statement with this year’s review.',
    impact: 'Tax impact is unknown until the tax year and notice figures are confirmed.',
    statement: ''
  }

  if (!/^\d{4}$/.test(year) || Number(year) < 1900) {
    return { ...result, action: 'Confirm the tax year', reason: 'The review needs the year printed on the appraisal notice.', nextStep: 'Enter that year. Use the most recent dated notice if next year’s notice is unavailable.' }
  }
  result.impact = describeImpact(market, capped, target)
  if (market !== null && capped !== null && capped > market) {
    return { ...result, action: 'Check the notice amounts', reason: 'The entered net appraised value exceeds the entered market value.', nextStep: 'Transcribe both whole-property amounts from the same parcel and year before assessing the change.' }
  }

  if (issue && evidence) {
    const topic = issueNames.get(issue.toLowerCase()) ?? issue
    result.statement = 'I request a review of my ' + year + ' property appraisal. The issue concerns ' + topic.replace(/[.!?]+$/, '') + '.\n\nMy supporting evidence:\n' + evidence
  }
  if (input.ownerOccupies === true && input.homestead !== 'confirmed') {
    if (input.homestead === 'absent') {
      return { ...result, action: 'Check homestead eligibility', reason: 'You report that you own and occupy this home as your primary residence and the exemption is absent from your ' + year + ' record.', nextStep: 'Check TCAD’s homestead eligibility and timing rules for your ownership and move-in dates. If you qualify, apply through TCAD and verify the exemption on the updated record.' }
    }
    return { ...result, action: 'Verify your homestead exemption', reason: 'You identify this home as your primary residence. The exemption status for ' + year + ' is unconfirmed.', nextStep: 'Look for the general residence homestead exemption in your dated parcel record or tax statement. If it is missing, check eligibility and any pending application with TCAD.' }
  }
  if (result.statement) {
    return { ...result, action: 'Review your evidence with the county record', reason: 'You identified a specific valuation concern and described the evidence for it.', nextStep: 'Verify the figures, parcel and relevant dates against the original documents. Edit the draft and check your notice for filing options and deadlines.' }
  }
  if (issue || evidence) {
    return { ...result, action: 'Document the valuation issue', reason: issue ? 'The issue needs a supporting fact and its source.' : 'The evidence needs a specific discrepancy or valuation concern.', nextStep: issue ? 'Describe what a floor plan, dated photo, repair estimate or comparable record shows and how it relates to this appraisal.' : 'Identify which fact or valuation in this year’s county record the document calls into question.' }
  }
  if (market === null) {
    return { ...result, action: 'Find the dated appraisal notice', reason: 'A year-specific market value has yet to be entered for ' + year + '.', nextStep: 'Use TCAD property search or your mailed notice. Confirm the parcel and year before copying the market and net appraised values.' }
  }
  return result
}

// Both scenarios use the same rates, so the difference isolates the proposed change.
// Texas Tax Code §26.06: annual tax = rate per $100 × taxable value / 100.
export function estimateTaxSavings(input = {}) {
  const upcomingYear = String(input.upcomingYear ?? '').trim()
  const rateYear = String(input.rateYear ?? '').trim()
  const validYear = year => /^\d{4}$/.test(year) && Number(year) >= 1900
  const annualLabel = validYear(upcomingYear) ? upcomingYear + ' estimated annual property tax' : 'Estimated annual property tax'
  const unavailable = reason => ({ available: false, baseline: null, scenario: null, savings: null, annualLabel, reason })

  if (!validYear(upcomingYear) || !validYear(rateYear) || Number(rateYear) > Number(upcomingYear)) {
    return unavailable('Choose the scenario tax year and enter the year of the adopted rates. Use rates from that year or an earlier year.')
  }
  if (input.ceilingApplies !== false) {
    return unavailable(input.ceilingApplies === true
      ? 'A tax ceiling applies. Ask the tax office for a calculation that accounts for each affected taxing unit’s ceiling.'
      : 'Check your statement for a tax ceiling and confirm whether one applies before estimating the annual bill.')
  }
  if (!Array.isArray(input.units) || input.units.length === 0 || input.confirmedInputs !== true) {
    return unavailable('Enter every taxing unit on your statement and confirm its dated rate and both projected taxable values after exemptions.')
  }
  let baselineCents = 0
  let scenarioCents = 0
  const names = new Set()
  for (const unit of input.units) {
    const name = typeof unit?.name === 'string' ? unit.name.trim().toLowerCase().replace(/\s+/g, ' ') : ''
    if (!name || [unit?.ratePer100, unit?.baselineTaxable, unit?.scenarioTaxable].some(value => noticeAmount(value) === null)) {
      return unavailable('Each taxing unit needs a name, a nonnegative rate per $100 and nonnegative taxable values for both scenarios. Enter zero explicitly when applicable.')
    }
    if (names.has(name)) return unavailable('There are two rows for the same taxing unit. Keep one row per unit on your statement.')
    names.add(name)

    // Multiplying by the per-$100 rate gives cents directly. Round each unit before summing.
    const roundTaxCents = taxable => {
      const cents = taxable * unit.ratePer100
      return Math.round(cents + Number.EPSILON * cents)
    }
    baselineCents += roundTaxCents(unit.baselineTaxable)
    scenarioCents += roundTaxCents(unit.scenarioTaxable)
    if (!Number.isSafeInteger(baselineCents) || !Number.isSafeInteger(scenarioCents)) {
      return unavailable('A value exceeds the calculation range. Check the rate units and taxable amounts on the statement.')
    }
  }
  const savingsCents = baselineCents - scenarioCents
  return {
    available: true,
    baseline: baselineCents / 100,
    scenario: scenarioCents / 100,
    savings: savingsCents / 100,
    annualLabel: annualLabel + ' at ' + rateYear + ' rates',
    reason: 'Both projections use the same ' + rateYear + ' rates and your projected taxable values for each unit. ' +
      (savingsCents < 0 ? 'The proposed scenario increases the estimated bill. ' : '') +
      'Final rates, exemptions and certified values can change the actual bill.'
  }
}
