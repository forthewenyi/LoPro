import { button, download, element } from './ui.js?v=2';
import * as store from './home-store.js';

const privacy = 'Only on this browser. Anyone with access to this browser or site storage may see your draft and files. Use a trusted device and keep originals. Clearing site data removes your copies.';

export function homeTools(state, {save, forget, switchYear, refresh}) {
  const section = element('div','','home-tools no-print');
  const status = element('span','','muted');
  status.setAttribute('role','status');
  status.dataset.saveStatus = '';
  const {year, saved, savedYears} = state;
  if (saved) {
    const select = element('select');
    select.setAttribute('aria-label','Review year');
    for (const n of [...new Set([...savedYears,year-1,year,year+1])].sort((a,b)=>b-a)) {
      if (n >= 1900 && n <= 2100) select.append(new Option(n+' review', n));
    }
    select.value = year;
    select.addEventListener('change',()=>switchYear(Number(select.value)));
    const manage = element('details');
    const remove = button('Forget home and erase all years',async ()=>{
      if (!window.confirm('Remove this home, every year’s draft and all saved files from this browser?')) return;
      try { await forget(); } catch { status.textContent = 'Could not erase the saved home. Try again.'; }
    },'text-button');
    manage.append(element('summary','Saved on this browser'),element('p',privacy),remove);
    section.append(select,button('Refresh records',refresh,'text-button'),manage);
  } else {
    const remember = button('Save this home',async ()=>{
      if (!window.confirm('Remember this home and automatically save your annual reviews here?\n\n'+privacy)) return;
      remember.disabled = true;
      try { await save(); }
      catch (err) {
        status.textContent = err.message?.startsWith('Forget the saved') ? 'Open your saved home and forget it before saving a different one.' : 'Browser storage is unavailable. Your draft is still open.';
        remember.disabled = false;
      }
    });
    section.append(remember,element('span','Reopens and refreshes on this browser.'));
  }
  section.append(status);
  return section;
}

export function evidenceFiles(state) {
  const {year,parcel:{id}} = state;
  const section = element('section','','files');
  const label = element('label','Add photos or PDFs','button secondary no-print');
  const input = element('input');
  input.type = 'file';
  input.accept = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif';
  input.multiple = true;
  label.append(input);
  const message = element('span','','no-print');
  message.setAttribute('role','status');
  const list = element('ul');
  const hint = element('p','Files stay in this browser. Keep originals and submit them separately to TCAD. Up to 20 MB per file.','muted no-print');
  section.append(element('h2','My '+year+' evidence'),label,hint,list,message);
  async function refresh() {
    const files = await store.listFiles(id,year);
    list.replaceChildren();
    for (const file of files) {
      const item = element('li');
      const save = button('Download',async ()=>{
        try {
          const blob = await store.readFile(id,year,file.id);
          if (!blob) throw new Error();
          download(blob,file.name);
        } catch { message.textContent = 'This file is unavailable.'; }
      },'text-button');
      const remove = button('Remove',async ()=>{
        if (!window.confirm('Remove '+file.name+' from this browser?')) return;
        try {
          await store.deleteFile(id,year,file.id);
          await refresh();
          message.textContent = 'Removed.';
        } catch { message.textContent = 'Could not remove the file.'; }
      },'text-button');
      item.append(element('span',file.name),save,remove);
      list.append(item);
    }
    section.classList.toggle('no-print',!files.length);
  }
  input.addEventListener('change',async ()=>{
    input.disabled = true;
    const errors = [];
    for (const file of input.files) {
      try { await store.addFile(id,year,file); }
      catch { errors.push(file.name); }
    }
    input.value = '';
    input.disabled = false;
    message.textContent = errors.length ? 'Could not save '+errors.join(', ')+'. Check type, size and browser storage.' : 'Saved in this browser.';
    await refresh().catch(()=>{message.textContent = 'Could not list the saved files.';});
  });
  refresh().catch(()=>{message.textContent = 'Could not access evidence files.';});
  return section;
}
