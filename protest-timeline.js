// Texas ordinary annual appraisal protests. All date arithmetic uses whole
// calendar days. UTC formatting keeps a mailed or hearing date from shifting.
const day = 86400000;
const label = new Intl.DateTimeFormat('en-US', {
  timeZone:'UTC', month:'long', day:'numeric', year:'numeric',
});
const sources = [
  {label:'Travis County protest deadline',url:'https://traviscad.org/events/deadline-to-file-a-protest/'},
  {label:'Texas Comptroller protest and hearing guide',url:'https://comptroller.texas.gov/taxes/property-tax/protests/'},
  {label:'TCAD informal meetings',url:'https://traviscad.org/informals'},
  {label:'Texas property tax bills',url:'https://comptroller.texas.gov/taxes/property-tax/bills/index.php'},
  {label:'Texas Comptroller weekend and holiday rules',url:'https://comptroller.texas.gov/taxes/property-tax/calendars/deadlines.php'},
];

function dateFromISO(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
  const date = new Date(value+'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value ? date : null;
}

export function austinToday() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',
  }).formatToParts(new Date());
  const get = type => parts.find(part => part.type === type).value;
  return dateFromISO([get('year'),get('month'),get('day')].join('-'));
}

function shift(date, days) {
  return new Date(date.getTime()+days*day);
}

function weekendOrHoliday(date) {
  const weekday = date.getUTCDay();
  if (weekday === 0 || weekday === 6) return true;
  const month = date.getUTCMonth()+1;
  const dayOfMonth = date.getUTCDate();
  // Recurring national and Texas holidays (Government Code §662.003).
  const fixed = ['01-01','01-19','03-02','04-21','06-19','07-04','08-27','11-11','12-24','12-25','12-26'];
  if (fixed.includes(date.toISOString().slice(5,10))) return true;
  const week = Math.ceil(dayOfMonth/7);
  if (weekday === 1 && (
    ((month === 1 || month === 2) && week === 3) || (month === 5 && dayOfMonth >= 25) ||
    (month === 9 && week === 1) || (month === 10 && week === 2))) return true;
  if (month !== 11) return false;
  return (weekday === 4 && week === 4) || (weekday === 5 && dayOfMonth >= 23 && dayOfMonth <= 29);
}

function nextBusinessDay(date) {
  let result = date;
  while (weekendOrHoliday(result)) result = shift(result,1);
  return result;
}

export function buildProtestTimeline({year,mailedDate='',deadline='',hearingDate='',asOf=''} = {}) {
  year = Number(year);
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return {steps:[],sources};
  const today = dateFromISO(asOf) || austinToday();
  const jan1 = new Date(Date.UTC(year,0,1));
  const may15 = new Date(Date.UTC(year,4,15));
  const forReview = value => {
    const date = dateFromISO(value);
    return date && date >= jan1 ? date : null;
  };
  const mailed = forReview(mailedDate);
  const printed = forReview(deadline);
  const hearing = forReview(hearingDate);
  const wrongNotice = (mailedDate && !mailed) || (deadline && !printed);
  const afterMail = mailed && shift(mailed,30);
  const ordinary = nextBusinessDay(afterMail > may15 ? afterMail : may15);
  const fileBy = printed || ordinary;
  const dateConflict = Boolean(printed && (printed < ordinary || (mailed && +printed !== +ordinary)));
  const deadlineStatus = printed ? 'From your notice' : mailed ? 'Calculated from mailing' : 'Planning date';
  const filingDetail = [
    wrongNotice ? 'A date you entered is invalid or predates this review year. Check the notice year and dates.' : '',
    printed ? 'Use the printed deadline you entered.' :
      'The ordinary deadline is the later of May 15 and 30 calendar days after the district mails your notice. For an electronic notice, use the district’s delivery date.',
    'A weekend or legal holiday moves the ordinary deadline to the next regular business day.',
    dateConflict ? 'The printed and calculated dates differ. Contact the district promptly to verify the earlier date before relying on an extension.' :
      printed ? 'Check the mailing date and confirm any special deadline with the district.' :
        'Confirm the exact deadline on your notice, especially for a late or corrected notice.',
    today > fileBy ? 'This date has passed. Check your filing record and ask the district about any available procedure.' :
      'If you decide to protest, submit the notice to the district and keep the confirmation.',
  ].filter(Boolean).join(' ');
  const steps = [
    {title:'Gather your records',when:'Start now',status:'Available now',
      detail:'Save this packet, the county property record and dated photos, measurements or closing records that support your concern.'},
    {title:'Document the home on the valuation date',when:label.format(jan1),status:today < jan1 ? 'Upcoming' : 'Valuation date',
      detail:'Document the property’s condition and features as of January 1 of the review year.'},
    {title:'Read the appraisal notice',when:mailed ? label.format(mailed) : 'Spring '+year+' (expected)',status:mailed ? 'Mailing date entered' : 'Awaiting notice details',
      detail:'Save the notice, verify the property ID and proposed values, and copy the mailing date and deadline printed on it.'},
    {title:'File a notice of protest if warranted',when:label.format(fileBy),status:deadlineStatus,detail:filingDetail},
    {title:'Request and review the district’s evidence',when:hearing ? label.format(shift(hearing,-14)) : 'After filing, before the hearing',status:hearing ? '14 days before your hearing' : 'Depends on hearing date',
      detail:'Request the records the district plans to use as soon as you file. Requested information generally must be delivered at least 14 days before the hearing for the district to use it. Follow the hearing instructions for your own exhibits.'},
    {title:'Consider an informal review',when:'Once the district processes your evidence',status:'Optional',
      detail:'Compare the appraiser’s explanation and any written offer with your exhibits. Keep your hearing appointment unless the district confirms the case is resolved.'},
    {title:'Attend the scheduled hearing',when:hearing ? label.format(hearing) : 'On the hearing notice',status:hearing ? 'Date you entered' : 'Awaiting hearing notice',
      detail:(hearingDate && !hearing ? 'Check the hearing date and review year you entered. ' : '')+'The appraisal review board generally sends the hearing notice at least 15 days in advance. Bring your exhibits and explain the facts and any value you can support.'},
    {title:'Read the written decision',when:'After the hearing',status:'Awaiting the order',
      detail:'Keep the appraisal review board’s written order and its delivery date. Read the appeal instructions promptly if you disagree.'},
    {title:'Check the final tax bill',when:'October '+year+' or later (expected)',status:'Awaiting the bill',
      detail:'When the tax office issues your bill, compare its final taxable values and exemptions with your records. Check the payment deadline directly on the bill.'},
  ];
  return {
    steps,sources,
    filing: {
      iso:fileBy.toISOString().slice(0,10), label:label.format(fileBy), status:deadlineStatus,
      conflict:dateConflict, passed:today > fileBy, daysLeft:(fileBy - today) / day,
      reminderDate:dateConflict && ordinary < fileBy ? ordinary.toISOString().slice(0,10) : fileBy.toISOString().slice(0,10),
    },
  };
}
