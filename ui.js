const currency = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2,
});
export function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  if (text !== '') node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function link(label, url, className = '') {
  const node = element('a', label.replace(/ ↗$/, ''), className);
  if (label.endsWith(' ↗')) node.classList.add('external');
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

export function button(label, handler, className = 'button secondary') {
  const node = element('button', label, className);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}

export function group(...nodes) {
  const row = element('div', '', 'actions');
  row.append(...nodes);
  return row;
}

export function amount(value) {
  return typeof value === 'number' && Number.isFinite(value) ? currency.format(value) : 'Unavailable';
}

export function disclosure(label, ...nodes) {
  const block = element('details','','report-details');
  block.append(element('summary',label),...nodes);
  return block;
}


export function download(data, filename) {
  const node = document.createElement('a');
  node.href = URL.createObjectURL(data);
  node.download = filename;
  node.click();
  setTimeout(() => URL.revokeObjectURL(node.href), 60000);
}
