// Opt-in, origin-local IndexedDB storage. Only the selected home can be written.
// Public county lookups never receive the contents of drafts or attachments.
const stores = ['home', 'years', 'files'];

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction(mode, operation) {
  if (!globalThis.indexedDB) throw new Error('Browser storage is unavailable.');
  const open = indexedDB.open('lopro-home', 1);
  open.onupgradeneeded = () => {
    const db = open.result;
    db.createObjectStore('home');
    db.createObjectStore('years');
    const files = db.createObjectStore('files', {autoIncrement:true, keyPath:'id'});
    files.createIndex('byYear', ['parcelId', 'year']);
  };
  const db = await result(open);
  const tx = db.transaction(stores, mode);
  db.close(); // Let this transaction finish without keeping an idle connection.
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('Local changes could not be saved.'));
  });
  try {
    const value = await operation(...stores.map(name => tx.objectStore(name)));
    await done; // An individual request can succeed before the quota check fails.
    return value;
  } catch (error) {
    try { tx.abort(); } catch { /* Already finished. */ }
    await done.catch(() => {});
    throw error;
  }
}

function yearKey(id, year) {
  if (!Number.isInteger(year) || year < 1900 || year > 2100) throw new Error('Invalid review year.');
  return [id, year];
}

// Always check the selected home inside the same transaction as the write.
// A delayed save after switching properties cannot resurrect the old home.
function updateHome(id, operation) {
  return transaction('readwrite', async (home, years, files) => {
    const parcel = await result(home.get('selected'));
    if (!parcel || parcel.id !== id) throw new Error('This home is no longer saved.');
    return operation(home, years, files);
  });
}

export function loadHome() {
  return transaction('readonly', async (home, years) => {
    const parcel = await result(home.get('selected'));
    if (!parcel) return null;
    const keys = await result(years.getAllKeys());
    return {parcel, years:keys.filter(([id]) => id === parcel.id).map(([,year]) => year).reverse()};
  });
}

export async function rememberHome(parcel) {
  if (!/^\d{1,16}$/.test(parcel?.id) || !(Number(parcel.id) > 0)) throw new Error('Select a county property to save.');
  return transaction('readwrite', async home => {
    const existing = await result(home.get('selected'));
    if (existing && existing.id !== parcel.id) throw new Error('Forget the saved home before saving another.');
    home.put(parcel, 'selected');
  });
}

export function forgetHome(id) {
  return updateHome(id, (home, years, files) => {
    home.clear();
    years.clear();
    files.clear();
  });
}

export function loadYear(id, year) {
  return transaction('readonly', async (_, years) => (await result(years.get(yearKey(id, year)))) ?? null);
}

function sourceId(data) {
  return data.sourceId ?? data.rows?.[0]?.sourceId;
}

// Both evidence types describe one release. Keep the previous pair on failure,
// but never fill a gap in a newer roll with a record from another edition.
function cacheEvidence(record, year, data, name, timeKey, now) {
  if (!Number.isInteger(data.year) || data.year > year || data.year < 1900) return false;
  const prior = record.caseEvidence ?? record.datedEvidence;
  if (prior) {
    if (data.year < prior.year || (data.year === prior.year && (data.asOf || '') < (prior.asOf || ''))) return false;
    if (data.year !== prior.year || sourceId(data) !== sourceId(prior)) {
      delete record.caseEvidence;
      delete record.caseCheckedAt;
      delete record.datedEvidence;
      delete record.datedCheckedAt;
    }
  }
  record[name] = data;
  record[timeKey] = record.checkedAt = now;
  return true;
}

export function saveYear(id, year, {draft, caseEvidence, datedEvidence}) {
  return updateHome(id, async (_, years) => {
    const key = yearKey(id, year);
    const record = await result(years.get(key)) || {};
    if (draft) {
      if (draft.inputs?.year !== year) throw new Error('The draft belongs to a different review year.');
      record.draft = draft;
    }
    // A failed refresh must not replace a verified record or advance its date.
    const row = caseEvidence?.rows?.[0];
    const now = new Date().toISOString();
    const savedCase = caseEvidence?.status === 'available' && row?.verification?.countyRecord &&
      row.id === id && row.year === caseEvidence.year &&
      cacheEvidence(record, year, caseEvidence, 'caseEvidence', 'caseCheckedAt', now);
    const savedProfile = datedEvidence?.status === 'verified' && datedEvidence.subject?.id === id &&
      cacheEvidence(record, year, datedEvidence, 'datedEvidence', 'datedCheckedAt', now);
    if (draft || savedCase || savedProfile) years.put(record, key);
  });
}

export async function addFile(id, year, file) {
  const supported = ['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif'];
  if (!(file instanceof File) || !supported.includes(file.type) || !file.size || file.size > 20 * 1024 ** 2) {
    throw new Error('Choose a PDF, JPEG, PNG, WebP, HEIC or HEIF file up to 20 MB.');
  }
  return updateHome(id, async (_, years, files) => {
    const key = yearKey(id, year);
    if (!await result(years.count(key))) years.add({}, key);
    const {name, type, size} = file;
    return result(files.add({parcelId:id, year, name, type, size, file}));
  });
}

export function listFiles(id, year) {
  return transaction('readonly', async (_, years, files) => {
    const rows = await result(files.index('byYear').getAll(yearKey(id, year)));
    return rows.map(({id, name, type, size}) => ({id, name, type, size}));
  });
}

export function readFile(id, year, fileId) {
  return transaction('readonly', async (_, years, files) => {
    const row = await result(files.get(fileId));
    return row?.parcelId === id && row.year === year ? row.file : null;
  });
}

export function deleteFile(id, year, fileId) {
  return updateHome(id, async (_, years, files) => {
    const row = await result(files.get(fileId));
    if (row?.parcelId === id && row.year === year) files.delete(fileId);
  });
}
