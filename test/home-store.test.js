import assert from 'node:assert/strict';
import test from 'node:test';
import { File } from 'node:buffer';
import {
  addFile, deleteFile, forgetHome, listFiles, loadHome, loadYear,
  readFile, rememberHome, saveYear,
} from '../home-store.js';

const db = await import('fake-indexeddb').catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
});
function storageTest(name, run) {
  test(name, {skip:db ? false : 'Install the fake-indexeddb dev dependency to run storage tests.'}, async () => {
    globalThis.indexedDB = new db.IDBFactory();
    globalThis.File ??= File;
    await run();
  });
}

const parcel = {id:'101', address:'101 Example Street'};
const id = parcel.id;
const other = {id:'102', address:'102 Example Street'};
const draft = {inputs:{year:2027, evidence:'Test note'}, savings:{units:[]}, statement:'My draft', reduction:3000};
const caseEvidence = {year:2026, status:'available', rows:[{id, year:2026, verification:{countyRecord:true}}]};
const datedEvidence = {year:2026, status:'verified', subject:{id}, comparables:[]};
const pdf = new File(['demo'], 'notice.pdf', {type:'application/pdf'});

storageTest('saves one home and isolates review years while county data arrives', async () => {
  assert.equal(await loadHome(), null);
  await rememberHome(parcel);
  await Promise.all([
    saveYear(id, 2027, {draft}),
    saveYear(id, 2027, {caseEvidence}),
    saveYear(id, 2027, {datedEvidence}),
  ]);
  const year = await loadYear(id, 2027);
  assert.deepEqual(year.draft, draft);
  assert.deepEqual(year.caseEvidence, caseEvidence);
  assert.deepEqual(year.datedEvidence, datedEvidence);
  assert.equal(year.checkedAt, new Date(year.checkedAt).toISOString());
  assert.equal(await loadYear(id, 2028), null);
  assert.equal(await loadYear(other.id, 2027), null);
  await assert.rejects(saveYear(id, 2028, {draft}), /different review year/);
  await saveYear(id, 2028, {draft:{inputs:{year:2028}}});
  assert.deepEqual(await loadHome(), {parcel, years:[2028, 2027]});
  assert.deepEqual(await loadYear(id, 2027), year);
});

storageTest('keeps verified data when refreshes fail or return a stale or foreign record', async () => {
  await rememberHome(parcel);
  await saveYear(id, 2027, {caseEvidence:{status:'loading'}, datedEvidence:{status:'unavailable'}});
  assert.equal(await loadYear(id, 2027), null);
  await saveYear(id, 2027, {caseEvidence, datedEvidence});
  const original = await loadYear(id, 2027);
  await saveYear(id, 2027, {caseEvidence:{status:'empty'}, datedEvidence:{status:'unavailable'}});
  await saveYear(id, 2027, {
    caseEvidence:{...caseEvidence, rows:[{...caseEvidence.rows[0], id:other.id}]},
    datedEvidence:{...datedEvidence, subject:other},
  });
  for (const year of [2025, 2028]) {
    await saveYear(id, 2027, {
      caseEvidence:{...caseEvidence, year, rows:[{...caseEvidence.rows[0], year}]},
      datedEvidence:{...datedEvidence, year},
    });
  }
  assert.deepEqual(await loadYear(id, 2027), original);
});

storageTest('does not mix appraisal editions or downgrade a same-year release', async () => {
  await rememberHome(parcel);
  const land = {...caseEvidence, rows:[{...caseEvidence.rows[0], sourceId:'legacy'}]};
  const profile = {...datedEvidence, sourceId:'legacy'};
  await saveYear(id, 2027, {draft, caseEvidence:land, datedEvidence:profile});
  const release = {asOf:'2026-12-15', sourceId:'updated'};
  await saveYear(id, 2027, {datedEvidence:{...profile, ...release}});
  await saveYear(id, 2027, {caseEvidence:land, datedEvidence:profile});
  const year = await loadYear(id, 2027);
  assert.equal(year.caseEvidence, undefined);
  assert.equal(year.caseCheckedAt, undefined);
  assert.equal(year.datedEvidence.sourceId, 'updated');
  assert.deepEqual(year.draft, draft);
  await saveYear(id, 2027, {caseEvidence:{...caseEvidence, ...release}});
  const refreshed = await loadYear(id, 2027);
  assert.equal(refreshed.caseEvidence.sourceId, refreshed.datedEvidence.sourceId);
});

storageTest('attaches private files only to the matching home and year', async () => {
  await rememberHome(parcel);
  await assert.rejects(addFile(id, 2027, new File(['html'], 'x.html', {type:'text/html'})), /PDF/);
  const fileId = await addFile(id, 2027, pdf);
  assert.deepEqual(await listFiles(id, 2027), [{id:fileId, name:pdf.name, type:pdf.type, size:pdf.size}]);
  assert.deepEqual(await listFiles(id, 2026), []);
  assert.equal(await readFile(other.id, 2027, fileId), null);
  assert.equal(await readFile(id, 2026, fileId), null);
  await deleteFile(id, 2026, fileId);
  assert.equal(await (await readFile(id, 2027, fileId)).text(), 'demo');
  await deleteFile(id, 2027, fileId);
  assert.equal(await readFile(id, 2027, fileId), null);
});

storageTest('forget erases all records and attachments and blocks late writes', async () => {
  await rememberHome(parcel);
  await saveYear(id, 2027, {draft});
  const fileId = await addFile(id, 2026, pdf);
  await assert.rejects(rememberHome(other), /Forget/);
  await assert.rejects(forgetHome(other.id), /no longer saved/);
  await forgetHome(id);
  assert.equal(await loadHome(), null);
  assert.equal(await loadYear(id, 2027), null);
  assert.equal(await readFile(id, 2026, fileId), null);
  await assert.rejects(saveYear(id, 2027, {draft}), /no longer saved/);
  await rememberHome(other);
  await assert.rejects(addFile(id, 2027, pdf), /no longer saved/);
  assert.deepEqual(await loadHome(), {parcel:other, years:[]});
});
