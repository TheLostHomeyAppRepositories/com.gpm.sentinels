'use strict';
// The remark in Settings on which Flow triggers cover each monitor, zone and group (GET /flow-alerts).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fakeApp, memoryStore } = require('./helpers/fake-app');

const ANY = { name: 'Any', data: { id: '*' } };
const pick = (id) => ({ name: id, data: { id } });
const GROUPS = { cards: ['started', 'finished', 'calibrated', 'cyclesReached', 'unusuallyLong', 'stillRunning'], stateCards: ['started', 'finished'], voltageCards: ['undervoltage', 'overvoltage', 'normalized'], temperatureCards: ['outOfRange', 'normalized', 'silent', 'noEffect'], rangeCards: ['outOfRange', 'normalized', 'silent', 'noEffect'], zoneCards: ['energyAbove'], groupCards: ['mismatchDetected', 'matchedAgain'] };

// `flows`: the filled in arguments per card, e.g. { 'voltageCards.overvoltage': [{ monitor: ANY }] }.
async function appWith(data, flows) {
  const app = fakeApp({ store: await memoryStore() });
  Object.assign(app.store.data, data);
  for (const [property, names] of Object.entries(GROUPS)) app[property] = Object.fromEntries(names.map((name) => [name, { getArgumentValues: async () => { const own = flows[`${property}.${name}`]; if (own instanceof Error) throw own; return own || []; } }]));
  return app;
}

test('a monitor is covered by a card set to it or to "Any", and an empty list means by none', async () => {
  const app = await appWith({ voltageMonitors: { v1: { id: 'v1' }, v2: { id: 'v2' } }, stateMonitors: { s1: { id: 's1' } }, groups: { g1: { id: 'g1' } } }, {
    'voltageCards.overvoltage': [{ monitor: ANY }, { monitor: pick('v1') }], 'voltageCards.undervoltage': [{ monitor: pick('v2') }], 'groupCards.mismatchDetected': [{ group: pick('g1') }]
  });
  assert.deepEqual(await app.getFlowAlerts(), {
    v1: [{ card: 'overvoltage', any: false }], v2: [{ card: 'undervoltage', any: false }, { card: 'overvoltage', any: true }],
    s1: [], g1: [{ card: 'mismatchDetected', any: false }]
  });
});

test('a card set to several monitors covers each of them', async () => {
  const app = await appWith({ voltageMonitors: { a: { id: 'a' }, b: { id: 'b' }, c: { id: 'c' } } }, { 'voltageCards.overvoltage': [{ monitor: { name: 'A, B', data: { ids: ['a', 'b'] } } }] });
  const own = [{ card: 'overvoltage', any: false }];
  assert.deepEqual(await app.getFlowAlerts(), { a: own, b: own, c: [] });
});

test('a card that can never fire for a monitor is not counted: no limit, no appliance', async () => {
  const every = [{ monitor: ANY }];
  const app = await appWith({
    temperatureMonitors: { bare: { id: 'bare', minTemperature: null, maxTemperature: null, linkedMonitorId: null }, full: { id: 'full', minTemperature: null, maxTemperature: 8, linkedMonitorId: 'device:ac' } },
    rangeMonitors: { tank: { id: 'tank', minValue: 0, maxValue: null } }, zoneMonitors: { z1: { id: 'z1', energyLimit: null }, z2: { id: 'z2', energyLimit: 5 } }
  }, { 'temperatureCards.outOfRange': every, 'temperatureCards.silent': every, 'temperatureCards.noEffect': every, 'rangeCards.outOfRange': every, 'rangeCards.noEffect': every, 'zoneCards.energyAbove': every });
  const names = Object.fromEntries(Object.entries(await app.getFlowAlerts()).map(([id, list]) => [id, list.map((alert) => alert.card)]));
  assert.deepEqual(names, { bare: ['silent'], full: ['outOfRange', 'silent', 'noEffect'], tank: ['outOfRange'], z1: [], z2: ['energyAbove'] });
});

test('when Homey does not answer it fails, instead of saying that no Flow covers a monitor', async () => {
  const app = await appWith({ voltageMonitors: { v1: { id: 'v1' } } }, { 'voltageCards.overvoltage': new Error('timeout') });
  await assert.rejects(app.getFlowAlerts(), /timeout/);
});

test('the page has a label for every card, and says nothing while it does not know', async () => {
  const page = { t: (text, values) => text.replace(/\{(\w+)\}/g, (all, key) => values[key]), document: { addEventListener() {} } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../settings/ui.js'), 'utf8'), page);
  for (const name of Object.values(GROUPS).flat()) assert.ok(page.FLOW_ALERT_LABELS[name], name);
  assert.equal(page.flowAlertsText(undefined), '');
  assert.equal(page.flowAlertsText([]), 'No Flow alerts');
  assert.equal(page.flowAlertsText([{ card: 'overvoltage', any: true }, { card: 'normalized', any: true }]), 'Flow alerts: overvoltage, back to normal (through "Any")');
  assert.equal(page.flowAlertsText([{ card: 'overvoltage', any: true }, { card: 'normalized', any: false }]), 'Flow alerts: overvoltage, back to normal');
});
