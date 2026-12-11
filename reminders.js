import { austinToday, buildProtestTimeline } from './protest-timeline.js?v=2';

export function defaultYear(today = austinToday()) {
  // After the fall tax bills, prepare for the next ordinary protest season.
  return today.getUTCFullYear() + (today.getUTCMonth() >= 9 ? 1 : 0);
}

function compact(date) {
  return date.toISOString().slice(0,10).replaceAll('-','');
}

// A calendar export is intentionally anonymous. No address, notes or account ID.
export function calendarFor(inputs, now = new Date()) {
  const { filing } = buildProtestTimeline(inputs);
  if (!filing || filing.passed) return '';
  const due = new Date(filing.reminderDate+'T00:00:00Z');
  const stamp = now.toISOString().replace(/[-:]/g,'').slice(0,15)+'Z';
  const days = 86400000;
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//LoPro//Travis County annual review//EN','CALSCALE:GREGORIAN'];
  function event(key, date, title, detail) {
    if (date > due) return;
    lines.push('BEGIN:VEVENT','UID:lopro-'+inputs.year+'-'+key+'@wenyichen.work','DTSTAMP:'+stamp,
      'DTSTART;VALUE=DATE:'+compact(date),'DTEND;VALUE=DATE:'+compact(new Date(+date+days)),
      'SUMMARY:'+title,'DESCRIPTION:'+detail,'URL:https://traviscad.org/protests/',
      'TRANSP:TRANSPARENT','BEGIN:VALARM','TRIGGER:-PT12H','ACTION:DISPLAY','DESCRIPTION:'+title,'END:VALARM','END:VEVENT');
  }
  event('photos',new Date(inputs.year+'-01-01T00:00:00Z'),'Document property condition','Save dated photos and repair estimates for January 1.');
  event('notice',new Date(inputs.year+'-04-01T00:00:00Z'),'Check for the TCAD appraisal notice','Check the printed deadline and update your LoPro review.');
  event('prepare',new Date(+due-14*days),'Review your property tax protest','Compare your notice to county records. File early if warranted.');
  event('file',new Date(+due-3*days),'Check your TCAD filing confirmation','You can add evidence later. Verify your filing deadline.');
  event('due',due,filing.conflict ? 'Verify conflicting TCAD dates immediately' :
    filing.status === 'From your notice' ? 'TCAD protest deadline per notice' : 'TCAD protest planning date',
    'Check the deadline on the notice. Keep proof of filing.');
  return [...lines,'END:VCALENDAR',''].join('\r\n');
}
