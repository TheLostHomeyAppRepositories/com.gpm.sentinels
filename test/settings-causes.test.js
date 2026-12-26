'use strict';
// "What changes this value?" in the Settings page: what the list offers, in which order, and what is sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const wait = () => new Promise((resolve) => setTimeout(resolve, 60));

test('the causes: devices of the sensor\'s zone, monitors, other devices; an Edit keeps the chosen one', async () => {
  const html = read('settings/index.html')
    .replace(/<script[^>]*src="\/homey\.js"[^>]*><\/script>/, () => `<script>${read('test/settings-harness/homey.js').replace(/zoneName: 'Hall'/g, "zoneName: 'Kitchen'")}</script>`)
    .replace(/<script src="([\w-]+\.js)"><\/script>/g, (tag, file) => `<script>${read(`settings/${file}`)}</script>`);
  const { window } = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true });
  const { document } = window;
  try {
    await new Promise((resolve) => window.addEventListener('load', resolve));
    await wait();
    document.getElementById('add-temperature-monitor-btn').click();
    await wait();
    const select = document.getElementById('temperature-add-linked');
    assert.equal(select.value, '');
    const groups = Array.from(select.querySelectorAll('optgroup')).map((group) => group.label);
    assert.deepEqual(groups, ['Devices in the same zone', 'Monitors', 'Other devices']);
    assert.match(select.querySelector('optgroup').textContent, /^Lamp \(Kitchen\)$/); // the thermometer is in the kitchen too
    const values = Array.from(select.options).map((option) => option.value);
    assert.ok(values.includes('a1') && values.includes('s1'));
    assert.ok(values.some((value) => value.startsWith('device:')), values.join());
    assert.equal(document.querySelector('#temperature-add-form .more-options').open, false);

    const edits = Array.from(document.querySelectorAll('#temperature-monitors-body button')).filter((element) => element.textContent === 'Edit');
    const names = Array.from(document.getElementById('temperature-monitors-body').textContent.matchAll(/Fridge|Freezer/g), ([name]) => name);
    const edit = edits[names.indexOf('Fridge') === 0 ? 0 : 1];
    edit.click();
    await wait();
    assert.equal(document.getElementById('temperature-edit-linked').value, 'device:d1');
    document.getElementById('temperature-edit-form').dispatchEvent(new window.Event('submit', { cancelable: true, bubbles: true }));
    await wait();
    const put = Array.from(window.__log).find((entry) => entry.call === 'PUT /temperature-monitors/t1');
    assert.equal(put.body.linkedMonitorId, 'device:d1');
    assert.match(document.getElementById('temperature-monitors-body').textContent, /Sonoff usually lowers it by 3\.2 °C in 1/);
  } finally { window.close(); }
});
