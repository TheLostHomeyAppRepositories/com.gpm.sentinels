'use strict';
// Zone monitors: the energy of the chosen meters added up from their counters, the readings side by side, one alert a day.
const test = require('node:test');
const assert = require('node:assert/strict');
const { recordEnergy, zoneEnergy, passedLimit } = require('../lib/zone-energy');
const { zoneWidgetSummary } = require('../lib/widget-summaries');
const { fakeApp, memoryStore } = require('./helpers/fake-app');

const at = (day, time = '12:00') => Date.parse(`2026-06-${String(day).padStart(2, '0')}T${time}:00Z`);
const item = (key, name = key) => ({ key, name, deviceId: name, capability: 'meter_power' });
const zone = (...items) => ({ items, meters: {}, readings: {}, days: [], energyLimit: null, alertedOn: null });
const total = (monitor, period, now) => zoneEnergy(monitor, period, 'UTC', now).energy;

test('energy is the difference between readings of the counter, on the local day of the reading', () => {
  const monitor = zone(item('k1'), item('k2'));
  recordEnergy(monitor, 'k1', 100, at(1), 'UTC');
  recordEnergy(monitor, 'k1', 100.5, at(1, '13:00'), 'UTC');
  recordEnergy(monitor, 'k2', 7, at(1), 'UTC');
  recordEnergy(monitor, 'k2', 9, at(1, '14:00'), 'UTC');
  recordEnergy(monitor, 'k1', 101.5, at(2, '02:00'), 'America/Sao_Paulo'); // still the 1st there
  recordEnergy(monitor, 'k1', 102, at(2), 'UTC');
  assert.deepEqual(monitor.days, [{ date: '2026-06-01', kwh: { k1: 1.5, k2: 2 } }, { date: '2026-06-02', kwh: { k1: 0.5 } }]);
  const day = zoneEnergy(monitor, 'day', 'UTC', at(1, '20:00'));
  assert.deepEqual([day.energy, day.items.map((one) => [one.name, one.energy])], [3.5, [['k2', 2], ['k1', 1.5]]]);
  assert.equal(total(monitor, 'week', at(2)), 4);
  assert.equal(total(monitor, 'week', at(8)), 0.5);
  assert.equal(zoneEnergy(monitor, 'month', 'UTC', at(2)).days.length, 30);
});

test('steps too small to store are not lost', () => {
  const monitor = zone(item('k1'));
  for (let i = 0; i <= 1000; i += 1) recordEnergy(monitor, 'k1', 5 + i * 0.00003, at(1) + i * 1000, 'UTC');
  assert.ok(Math.abs(total(monitor, 'day', at(1, '20:00')) - 0.03) < 0.001);
});

test('a counter that was reset goes on from there, and one that only stumbled does not add its whole total', () => {
  const reset = zone(item('k1'));
  [500, 501, 0, 0.2, 0.5].forEach((value, i) => recordEnergy(reset, 'k1', value, at(1) + i * 60000, 'UTC'));
  assert.equal(total(reset, 'day', at(1, '20:00')), 1.5);
  const stumble = zone(item('k1'));
  [500, 501, 0, 0, 501.25, 502].forEach((value, i) => recordEnergy(stumble, 'k1', value, at(1) + i * 60000, 'UTC'));
  assert.equal(total(stumble, 'day', at(1, '20:00')), 2);
});

test('after a restart the use meanwhile counts on the same day only', () => {
  const monitor = zone(item('k1'));
  recordEnergy(monitor, 'k1', 10, at(1), 'UTC');
  recordEnergy(monitor, 'k1', 11, at(1, '15:00'), 'UTC', { resumed: true });
  recordEnergy(monitor, 'k1', 20, at(3), 'UTC', { resumed: true });
  recordEnergy(monitor, 'k1', 20.5, at(3, '13:00'), 'UTC');
  assert.deepEqual(monitor.days.map((day) => [day.date, day.kwh.k1]), [['2026-06-01', 1], ['2026-06-03', 0.5]]);
});

test('ninety days are kept, small enough for the settings', () => {
  const monitor = zone(item('k1'));
  for (let i = 0; i < 200; i += 1) recordEnergy(monitor, 'k1', i, at(1) + i * 86400000, 'UTC');
  assert.ok(monitor.days.length <= 100 && monitor.days.length >= 30, String(monitor.days.length));
});

test('the limit is told once a day, and not without one', () => {
  const monitor = zone(item('k1'));
  recordEnergy(monitor, 'k1', 0, at(1), 'UTC');
  recordEnergy(monitor, 'k1', 3, at(1, '13:00'), 'UTC');
  assert.equal(passedLimit(monitor, 'UTC', at(1, '13:00')), false);
  monitor.energyLimit = 2;
  assert.deepEqual([at(1, '13:00'), at(1, '14:00'), at(2)].map((now) => passedLimit(monitor, 'UTC', now)), [true, false, false]);
  recordEnergy(monitor, 'k1', 6, at(2, '13:00'), 'UTC');
  assert.equal(passedLimit(monitor, 'UTC', at(2, '13:00')), true);
});

// The app with a gateway holding `devices`: { id: { name, zoneName, values: { capability: [value, units] } } }.
async function runtime(devices) {
  const fired = []; const handlers = {}; const events = [];
  const device = (id) => {
    const { name, values, seen = Date.now() } = devices[id];
    return { id, name, lastSeenAt: null, capabilities: Object.keys(values), capabilitiesObj: Object.fromEntries(Object.entries(values).map(([cap, [value, units]]) => [cap, { value, units, title: cap, lastUpdated: new Date(seen) }])) };
  };
  const app = fakeApp({
    store: await memoryStore(), _logEvent: (text) => events.push(text), inAppContext: (fn) => Promise.resolve().then(fn),
    zoneCards: { energyAbove: { trigger: async (tokens, state) => { fired.push({ tokens, state }); } } },
    homey: { setTimeout: () => 0 },
    gateway: {
      getDevice: async (id) => { if (!devices[id]) throw new Error('Not Found: Device'); return device(id); },
      subscribeCapabilities: async (owner, id, capability, aux, handler) => {
        if (!devices[id]) throw new Error('Not Found: Device');
        handlers[`${id}|${capability}`] = (value, time = Date.now()) => handler(value, time, device(id));
        await handler(devices[id].values[capability][0], Date.now(), device(id));
      },
      unsubscribeCapabilities: (owner, id, capability) => { delete handlers[`${id}|${capability}`]; }
    }
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { app, fired, handlers, events, settle };
}
const kitchen = () => ({
  fridge: { name: 'Fridge', values: { meter_power: [50, 'kWh'], onoff: [true] } }, oven: { name: 'Oven', values: { meter_power: [9, 'kWh'] } },
  thermo: { name: 'Thermo', values: { measure_temperature: [24.5, '°C'], measure_humidity: [60, '%'] } }
});
const ALL = ['fridge|meter_power', 'oven|meter_power', 'thermo|measure_temperature'];

test('the chosen items are followed: total, share, readings, list, widget and statistics', async () => {
  const { app, handlers, settle } = await runtime(kitchen());
  const monitor = await app._createZoneMonitor({ zoneName: 'Kitchen', items: ALL });
  await settle();
  assert.deepEqual(Object.keys(handlers).sort(), [...ALL].sort());
  await handlers['fridge|meter_power'](50.4);
  await handlers['oven|meter_power'](10.6);
  const [row] = app.getZoneMonitorsSummary('day');
  assert.deepEqual([row.name, row.energy, row.meters, row.energyItems.map((one) => [one.name, one.energy])], ['Kitchen', 2, 2, [['Oven', 1.6], ['Fridge', 0.4]]]);
  assert.deepEqual(row.readings.map(({ name, value, unit, old }) => [name, value, unit, old]), [['Thermo', 24.5, '°C', false]]);
  assert.deepEqual(row.items.map((one) => one.id), ALL);
  assert.equal(row.dailyBreakdown.length, 7);
  const widget = zoneWidgetSummary([row], 'day');
  assert.deepEqual([widget.total, widget.items[0].energy, widget.items[0].energyItems.length], [1, 2, 2]);
  assert.equal(app._zoneMonitor({ data: { id: monitor.id } }), monitor);
});

test('what cannot be chosen is refused, and nothing is created', async () => {
  const { app } = await runtime(kitchen());
  await assert.rejects(app._createZoneMonitor({ zoneName: 'Kitchen', items: [] }), /at least one/);
  await assert.rejects(app._createZoneMonitor({ zoneName: 'Kitchen', items: ['fridge|onoff'] }), /energy meters/);
  await assert.rejects(app._createZoneMonitor({ zoneName: 'Kitchen', items: ALL, energyLimit: 'abc' }), /limit/);
  await assert.rejects(app._createZoneMonitor({ items: ALL }), /zone/);
  assert.deepEqual(Object.keys(app.store.data.zoneMonitors), []);
});

test('an item taken out takes its history along, and the others keep theirs', async () => {
  const { app, handlers, settle } = await runtime(kitchen());
  const monitor = await app._createZoneMonitor({ zoneName: 'Kitchen', items: ALL });
  await settle();
  await handlers['fridge|meter_power'](51);
  await handlers['oven|meter_power'](11);
  await app.updateZoneMonitorSettings(monitor, { name: 'Cooking', items: ['oven|meter_power', 'thermo|measure_humidity'], energyLimit: '' });
  await settle();
  assert.deepEqual(Object.keys(handlers).sort(), ['oven|meter_power', 'thermo|measure_humidity']);
  assert.deepEqual([monitor.name, app._zoneSummary(monitor, 'day').energy, Object.keys(monitor.readings)], ['Cooking', 2, ['k4']]);
  await app.resetZoneMonitorStats(monitor);
  await handlers['oven|meter_power'](11.5);
  assert.equal(app._zoneSummary(monitor, 'day').energy, 0.5);
  await app.removeZoneMonitor(monitor);
  assert.deepEqual([Object.keys(handlers), Object.keys(app.store.data.zoneMonitors)], [[], []]);
});

test('passing the limit starts the Flow card with the tokens it declares', async () => {
  const { app, fired, handlers, events, settle } = await runtime(kitchen());
  const monitor = await app._createZoneMonitor({ zoneName: 'Kitchen', items: ALL, energyLimit: '1,5' });
  await settle();
  await handlers['oven|meter_power'](10);
  assert.equal(fired.length, 0);
  await handlers['oven|meter_power'](10.75);
  await handlers['oven|meter_power'](12);
  assert.equal(fired.length, 1);
  const [{ tokens, state }] = fired;
  const declared = require('../.homeycompose/flow/triggers/zone_energy_above.json').tokens;
  assert.deepEqual(Object.keys(tokens).sort(), declared.map((token) => token.name).sort());
  for (const token of declared) assert.equal(typeof tokens[token.name], token.type, token.name);
  assert.deepEqual(state, { monitorId: monitor.id });
  assert.equal(tokens.message, 'Kitchen has used 1.75 kWh today, above 1.5 kWh. Most: Oven (1.75 kWh).');
  assert.deepEqual(events, [tokens.message]);
});

test('a device that is gone is flagged and does not stop the others or an edit; back again, it is followed', async () => {
  const devices = kitchen();
  const { app, handlers, settle } = await runtime(devices);
  const monitor = await app._createZoneMonitor({ zoneName: 'Kitchen', items: ALL });
  await settle();
  const { fridge } = devices;
  delete devices.fridge; delete handlers['fridge|meter_power'];
  app._checkZoneDevices(new Set(Object.keys(devices)));
  assert.deepEqual(monitor.items.map((one) => Boolean(one.missing)), [true, false, false]);
  await app.updateZoneMonitorSettings(monitor, { items: ALL, energyLimit: 3 });
  assert.equal(monitor.energyLimit, 3);
  devices.fridge = fridge;
  app._checkZoneDevices(new Set(Object.keys(devices)));
  await settle();
  assert.ok(handlers['fridge|meter_power']);
  assert.equal(monitor.items[0].missing, false);
});

test('a quiet sensor Homey has heard from is still current; one that stopped is shown as old', async () => {
  const devices = kitchen();
  const { app, settle } = await runtime(devices);
  const monitor = await app._createZoneMonitor({ zoneName: 'Kitchen', items: ['thermo|measure_temperature'] });
  await settle();
  const later = Date.now() + 4 * 3600000;
  await app._refreshZoneReadings(later);
  assert.equal(app._zoneSummary(monitor, 'day', later).readings[0].old, true);
  devices.thermo.seen = later - 60000;
  await app._refreshZoneReadings(later);
  assert.equal(app._zoneSummary(monitor, 'day', later).readings[0].old, false);
});

test('the list sends every field of the Settings fixture', async () => {
  const { app, settle } = await runtime(kitchen());
  await app._createZoneMonitor({ zoneName: 'Kitchen', items: ALL });
  await settle();
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, 'settings-harness/homey.js'), 'utf8');
  let homey;
  require('node:vm').runInNewContext(source, { window: { addEventListener: (event, run) => run() }, onHomeyReady: (value) => { homey = value; }, setTimeout: (run) => run() });
  let fixture;
  homey.api('GET', '/zone-monitors', (error, result) => { fixture = result; });
  const [sent] = app.getZoneMonitorsSummary('day');
  const missing = (wanted, got) => Object.keys(wanted).filter((key) => !(key in got));
  assert.deepEqual([missing(fixture[0], sent), missing(fixture[0].energyItems[0], sent.energyItems[0]), missing(fixture[0].readings[0], sent.readings[0]), missing(fixture[0].items[0], sent.items[0])], [[], [], [], []]);
});
