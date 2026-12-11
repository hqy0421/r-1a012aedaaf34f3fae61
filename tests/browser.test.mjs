import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { serve } from '../tools/serve.mjs';
import { openChromium } from './chromium.mjs';

let server;
let chromium;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

before(async () => {
  server = await serve();
  chromium = await openChromium();
});

after(async () => {
  if (chromium) await chromium.close();
  if (server) await server.close();
});

function selectText(start, end = start) {
  return '(() => {const el = document.querySelector("#editor"); el.focus(); el.setSelectionRange('
    + start + ', ' + end + '); return el.value;})()';
}

test('Chromium generates trusted candidate updates and retains a separate formal preview', async () => {
  const page = await chromium.page(server.url);
  try {
    await page.evaluate('window.imeEvents = []; for (const type of ["compositionstart","compositionupdate","compositionend"]) document.querySelector("#editor").addEventListener(type, e => imeEvents.push({type:e.type,text:e.data,native:e.isTrusted}));');
    const original = await page.evaluate(selectText(0));
    await page.compose('河');
    await page.until('document.querySelector(".proof-candidate")?.textContent === "河"');
    assert.equal(await page.evaluate('document.querySelector("#formal-proof .proof-line").textContent.startsWith("春潮")'), true);
    await page.compose('河口');
    await page.until('document.querySelector(".proof-candidate")?.textContent === "河口"');
    await page.insert('河口');
    await page.until('document.querySelector("#formal-proof .proof-line").textContent.startsWith("河口春潮")');
    assert.equal(await page.evaluate('document.querySelector("#editor").value'), '河口' + original);
    const events = await page.evaluate('imeEvents');
    assert.equal(events[0].type, 'compositionstart');
    assert.ok(events.some((event) => event.type === 'compositionend' && event.text === '河口'));
    assert.ok(events.filter((event) => event.type !== 'compositionend').every((event) => event.native), JSON.stringify(events));
  } finally {
    await page.close();
  }
});

test('opening a long sample reports real candidate frame timing and request transfer', async () => {
  const page = await chromium.page(server.url);
  try {
    await page.evaluate('document.querySelector("#sample").value="long"; document.querySelector("#sample").dispatchEvent(new Event("change"));');
    await page.evaluate(selectText(4));
    await page.compose('长稿');
    await page.until('document.querySelector("#frame-rows [data-frame-event]")');
    const metrics = await page.evaluate('({count:document.querySelectorAll("#candidate-proof .proof-line").length, prompt:document.querySelector("#preview-meter").textContent, entries:performance.getEntriesByType("resource").filter(e => e.name.includes("/input/")).map(e => ({url:e.name,bytes:e.encodedBodySize}))})');
    assert.equal(metrics.count, 353);
    assert.match(metrics.prompt, /含候选.*ms/);
    assert.ok(metrics.entries.some((entry) => entry.url.endsWith('/input/session.js') && entry.bytes > 0));
    await page.compose('');
  } finally {
    await page.close();
  }
});

test('selected sample accepts ordinary edits and stores them across reuse', async () => {
  const page = await chromium.page(server.url);
  try {
    await page.evaluate(selectText(0));
    await page.insert('复校。');
    await page.until('document.querySelector("#formal-proof .proof-line").textContent.startsWith("复校。")');
    await page.click('#save-draft');
    await page.click('#reset-sample');
    assert.equal(await page.evaluate('document.querySelector("#editor").value.startsWith("复校。")'), false);
    await page.click('#open-draft');
    assert.equal(await page.evaluate('document.querySelector("#editor").value.startsWith("复校。")'), true);
  } finally {
    await page.close();
  }
});

test('first bridge candidate replaces inline, cancel restores, and margin anchors survive confirmation', async () => {
  const page = await chromium.page(server.url);
  try {
    await page.until('Boolean(document.querySelector("#editor")?.value)');
    const original = await page.evaluate('document.querySelector("#editor").value');
    const first = original.indexOf('旧桥');
    const second = original.indexOf('旧桥', first + 1);
    const qing = original.indexOf('青灯');
    assert.equal(first, 4);
    assert.equal(second, 11);
    assert.equal(qing, 21);

    // Candidate over the FIRST 旧桥 must render inline at that exact spot.
    await page.evaluate(selectText(first, first + 2));
    await page.compose('桥');
    await page.until(`(() => {
      const line = document.querySelector('#candidate-proof article[data-section="foreword"] .proof-line[data-line="1"]');
      const mark = line?.querySelector('.proof-candidate');
      return mark?.textContent === '桥' && line.textContent === '春潮抵达桥。候鸟停在旧桥东边。';
    })()`);
    const inline = await page.evaluate(`(() => {
      const line = document.querySelector('#candidate-proof article[data-section="foreword"] .proof-line[data-line="1"]');
      const mark = line.querySelector('.proof-candidate');
      return {
        lineText: line.textContent,
        anchorStart: mark.dataset.anchorStart,
        anchorEnd: mark.dataset.anchorEnd,
        oldBridges: (line.textContent.match(/旧桥/g) || []).length,
        tailLines: document.querySelectorAll('#candidate-proof .proof-candidate-line').length,
        word: document.querySelector('#floating-word').textContent
      };
    })()`);
    assert.equal(inline.lineText, '春潮抵达桥。候鸟停在旧桥东边。');
    assert.equal(inline.anchorStart, '4');
    assert.equal(inline.anchorEnd, '6');
    assert.equal(inline.oldBridges, 1);
    assert.equal(inline.tailLines, 0);
    assert.equal(inline.word, '桥');

    // Cancelling the composition restores the original sentence and selection.
    await page.compose('');
    await page.until('document.querySelector("#floating-candidate").hidden === true');
    await page.until('document.querySelectorAll("#candidate-proof .proof-candidate").length === 0');
    const restored = await page.evaluate(`(() => ({
      value: document.querySelector('#editor').value,
      start: document.querySelector('#editor').selectionStart,
      end: document.querySelector('#editor').selectionEnd
    }))()`);
    assert.equal(restored.value, original);
    assert.deepEqual([restored.start, restored.end], [first, first + 2]);

    // One margin note on the edited first bridge, one on later unchanged text.
    async function addMargin(start, end, note) {
      await page.evaluate(`(() => {
        const el = document.querySelector('#editor');
        el.focus();
        el.setSelectionRange(${start}, ${end});
        document.querySelector('#annotation-text').value = ${JSON.stringify(note)};
        document.querySelector('#add-margin').click();
      })()`);
    }
    await addMargin(first, first + 2, '第一处旧桥眉注');
    await addMargin(qing, qing + 2, '后文青灯眉注');

    // Confirm the same candidate and let the manuscript commit.
    await page.evaluate(selectText(first, first + 2));
    await page.compose('桥');
    await page.until('document.querySelector("#candidate-proof .proof-candidate")?.textContent === "桥"');
    await page.insert('桥');
    await page.until(`document.querySelector('#formal-proof article[data-section="foreword"] .proof-line[data-line="1"]').textContent.startsWith('春潮抵达桥')`);
    await sleep(120);

    const newText = await page.evaluate('document.querySelector("#editor").value');
    const qingNew = newText.indexOf('青灯');
    assert.equal(newText, '春潮抵达桥。候鸟停在旧桥东边。\n第二行有青灯和纸船。\n在河岸抄录台听见第一班渡船。');
    assert.equal(qingNew, qing - 1);
    assert.equal(newText.indexOf('旧桥'), second - 1);

    // Sidebar marks the actually edited note 待复核 and keeps the other current.
    const rows = await page.evaluate(`[...document.querySelectorAll('#annotation-list li[data-annotation-row]')].map(li => ({
      id: li.dataset.annotationRow, status: li.dataset.status, text: li.textContent
    }))`);
    const touchedRow = rows.find((row) => row.id === 'margin-1');
    const laterRow = rows.find((row) => row.id === 'margin-2');
    assert.equal(touchedRow.status, 'review');
    assert.ok(touchedRow.text.includes('待复核'));
    assert.ok(touchedRow.text.includes('原字句「旧桥」'));
    assert.equal(laterRow.status, 'current');
    assert.ok(laterRow.text.includes('青灯'));
    assert.ok(laterRow.text.includes('原句相符'));

    // Clicking the unchanged note locates the remapped 青灯 position.
    await page.evaluate(`document.querySelector('[data-open-annotation="margin-2"]').click()`);
    await sleep(80);
    const laterJump = await page.evaluate(`(() => {
      const el = document.querySelector('#editor');
      return { start: el.selectionStart, end: el.selectionEnd, text: el.value.slice(el.selectionStart, el.selectionEnd) };
    })()`);
    assert.deepEqual(laterJump, { start: qingNew, end: qingNew + 2, text: '青灯' });

    // Clicking the touched note stays on the first bridge replacement, never
    // jumps to the identical 旧桥 at the second occurrence.
    await page.evaluate(`document.querySelector('[data-open-annotation="margin-1"]').click()`);
    await sleep(80);
    const touchedJump = await page.evaluate(`(() => {
      const el = document.querySelector('#editor');
      return { start: el.selectionStart, end: el.selectionEnd, text: el.value.slice(el.selectionStart, el.selectionEnd) };
    })()`);
    assert.deepEqual(touchedJump, { start: 4, end: 5, text: '桥' });

    // The handoff file carries positional locators and the review flag.
    await page.evaluate(`(() => {
      window.__handoffBlob = null;
      const originalCreate = URL.createObjectURL;
      URL.createObjectURL = function (blob) { window.__handoffBlob = blob; return originalCreate.call(URL, blob); };
    })()`);
    await page.click('#export-handoff');
    await page.until('window.__handoffBlob instanceof Blob');
    const handoff = JSON.parse(await page.evaluate('window.__handoffBlob.text()'));
    assert.equal(handoff.manuscript, 'short');
    const touchedReport = handoff.marginNotes.find((note) => note.id === 'margin-1');
    const laterReport = handoff.marginNotes.find((note) => note.id === 'margin-2');
    assert.equal(touchedReport.quotation, '旧桥');
    assert.equal(touchedReport.status, 'review');
    assert.equal(touchedReport.statusLabel, '待复核');
    assert.deepEqual(touchedReport.locator, { start: 4, end: 5, direction: 'none' });
    assert.equal(laterReport.quotation, '青灯');
    assert.equal(laterReport.status, 'current');
    assert.equal(laterReport.statusLabel, '原句相符');
    assert.deepEqual(laterReport.locator, { start: qingNew, end: qingNew + 2, direction: 'none' });
    assert.equal(laterReport.line, 2);

    // Formal section confirmation does not clear the re-review flag.
    await page.click('#mark-proof');
    await sleep(150);
    const afterApprove = await page.evaluate(`[...document.querySelectorAll('#annotation-list li[data-annotation-row]')].map(li => ({
      id: li.dataset.annotationRow, status: li.dataset.status, text: li.textContent
    }))`);
    assert.equal(afterApprove.find((row) => row.id === 'margin-1').status, 'review');
    assert.ok(afterApprove.find((row) => row.id === 'margin-1').text.includes('待复核'));
    assert.equal(afterApprove.find((row) => row.id === 'margin-2').status, 'current');
    await page.evaluate(`document.querySelector('[data-open-annotation="margin-2"]').click()`);
    await sleep(80);
    assert.equal(await page.evaluate(`document.querySelector('#editor').value.slice(document.querySelector('#editor').selectionStart, document.querySelector('#editor').selectionEnd)`), '青灯');
  } finally {
    await page.close();
  }
});
