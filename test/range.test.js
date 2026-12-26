'use strict';
// Range monitors: any other number with its history, and its value when what changes it starts and stops.
process.env.TZ = 'UTC';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RangeEngine, isRangeCapability, displayState } = require('../lib/range-engine');
const { noteReading, runStarted, runFinished, settleRun, runStatistics } = require('../lib/linked-runs');
const { rangeStatistics, rangeChart, generateTextReport } = require('../lib/statistics');
const { encodeRows, decodeRows } = require('../lib/storage-format');
const { fakeApp, memoryStore } = require('./helpers/fake-app');
const api = require('../api');

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const T0 = Date.UTC(2026, 11, 24, 6, 0, 0);
const engine = new RangeEngine();
const device = { id: 'd', name: 'Tank', capabilitiesObj: { measure_liquid_level: { units: '%' } } };
async function monitorWith(settings) { return (await memoryStore()).createRangeMonitor({ device, capability: 'measure_liquid_level', ...settings }); }
const feed = (monitor, rows) => rows.flatMap(([minute, value]) => {
  noteReading(monitor, value, T0 + minute * MIN);
  return engine.processSample(monitor, { value, timestamp: T0 + minute * MIN });
});

test('it takes any measurement that has no monitor of its own', () => {
  assert.deepEqual(['measure_liquid_level', 'measure_humidity', 'measure_co2', 'measure_current'].map(isRangeCapability), [true, true, true, true]);
  assert.deepEqual(['measure_power', 'measure_voltage.a', 'measure_temperature.fridge', 'measure_battery', 'onoff', undefined].map(isRangeCapability), [false, false, false, false, false, false]);
});

test('without limits it keeps the history and never alerts; with one it says too low after the wait', async () => {
  const free = await monitorWith({});
  assert.deepEqual([free.unit, free.minValue, free.maxValue], ['%', null, null]);
  assert.deepEqual(feed(free, [[0, 80], [60, 1], [120, 1]]), []);
  assert.equal(rangeStatistics(free, 'day', 'UTC', T0 + 120 * MIN).min_value, 1);

  const limited = await monitorWith({ minValue: '30' });
  const [event] = feed(limited, [[0, 28], [31, 25]]);
  assert.deepEqual([event.type, event.eventType, event.value, event.limit], ['started', 'TOO_LOW', 25, 30]);
  assert.equal(displayState(limited), 'TOO_LOW');
});

test('periods survive the compact storage and the daily fold, and the chart shows both', async () => {
  const store = await memoryStore();
  const monitor = store.createRangeMonitor({ device, capability: 'measure_liquid_level' });
  feed(monitor, [[0, 80], [50, 50], [100, 60], [140, 60]]);
  assert.deepEqual(decodeRows('rangePeriod', JSON.parse(JSON.stringify(encodeRows('rangePeriod', monitor.periods)))), monitor.periods);
  const later = T0 + 10 * DAY;
  const before = rangeStatistics(monitor, 'month', 'UTC', later);
  store.consolidateHistory('UTC', later);
  assert.deepEqual([monitor.periods.length, monitor.dailySummaries.length], [0, 1]);
  assert.deepEqual(rangeStatistics(monitor, 'month', 'UTC', later), before);
  monitor.silentSince = T0 + 140 * MIN;
  const chart = rangeChart(monitor, 'month', 'UTC', later);
  assert.equal(chart.length, 30);
  assert.deepEqual(chart.filter(Boolean).map(([, ...values]) => values), [[Math.round(before.average_value * 100) / 100, 50, 80]]);
});

test('the chart holds the last reading until now, and leaves a gap where the sensor was silent', async () => {
  const monitor = await monitorWith({ staleMinutes: 60 });
  feed(monitor, [[0, 80]]);
  engine.tick(monitor, T0 + 200 * MIN);
  feed(monitor, [[600, 40]]);
  const chart = rangeChart(monitor, 'day', 'UTC', T0 + 660 * MIN);
  assert.equal(chart.length, 96);
  assert.equal(chart[95][1], 40);
  const at = (minute) => chart[Math.floor((T0 + minute * MIN - (T0 + 660 * MIN - DAY)) / (15 * MIN))];
  assert.equal(at(400), null);
  assert.equal(at(-100), null);
});

test('a run notes the level at its start, and the level at its stop only once the water is calm', async () => {
  const monitor = await monitorWith({});
  feed(monitor, [[0, 47]]);
  runStarted(monitor, T0 + MIN);
  feed(monitor, [[20, 57], [45, 71]]);
  runFinished(monitor, T0 + 46 * MIN);
  assert.equal(settleRun(monitor, T0 + 48 * MIN), null);
  feed(monitor, [[50, 80]]);
  assert.equal(settleRun(monitor, T0 + 51 * MIN).endValue, 80);
  assert.equal(settleRun(monitor, T0 + 52 * MIN), null);
  assert.deepEqual(runStatistics(monitor), { runCount: 1, usualStart: 47, usualStop: 80 });
});

test('a stop seen too late, or not at all, gives no level for the stop', async () => {
  const monitor = await monitorWith({ staleMinutes: 6000 });
  feed(monitor, [[0, 47]]);
  runStarted(monitor, T0);
  runFinished(monitor, T0 + 40 * MIN);
  assert.equal(settleRun(monitor, T0 + 400 * MIN).endValue, null);
  runStarted(monitor, T0 + 500 * MIN);
  runStarted(monitor, T0 + 900 * MIN);
  assert.deepEqual(monitor.runs.map((run) => run.endValue), [null, null, null]);
  assert.equal(runStatistics(monitor).usualStop, null);
});

const live = (value, reportedAt) => ({
  id: 'd', name: 'Tank', capabilities: ['measure_liquid_level', 'measure_battery'], lastSeenAt: null,
  capabilitiesObj: { measure_liquid_level: { value, units: '%', lastUpdated: new Date(reportedAt) }, measure_battery: { value: 48 } }
});

async function runtime(current) {
  const fired = [];
  const card = (name) => ({ trigger: async (tokens, state) => { fired.push({ name, tokens, state }); } });
  const app = fakeApp({
    store: await memoryStore(), rangeEngine: engine, _logEvent: () => {}, inAppContext: (fn) => Promise.resolve().then(fn),
    rangeCards: { outOfRange: card('outOfRange'), normalized: card('normalized'), silent: card('silent') },
    gateway: {
      getDevice: async () => current.device, unsubscribeCapabilities: () => {},
      subscribeCapabilities: async (id, deviceId, capability, aux, handler) => { current.handler = handler; await handler(current.device.capabilitiesObj[capability].value, Date.now(), current.device); }
    }
  });
  return { app, fired };
}

test('the triggers carry the tokens their cards declare, never a null', async () => {
  const now = Date.now();
  const current = { device: live(20, now) };
  const { app, fired } = await runtime(current);
  const monitor = await app._createRangeMonitor({ deviceId: 'd', capability: 'measure_liquid_level', minValue: 30, delayMinutes: 0 });
  await current.handler(50, now + MIN, live(50, now + MIN));
  await app._checkRangeMonitors(now + 500 * MIN);
  const files = { outOfRange: 'range_out_of_range', normalized: 'range_returned_to_normal', silent: 'range_sensor_silent' };
  assert.deepEqual(fired.map(({ name }) => name), Object.keys(files));
  assert.equal(fired[0].tokens.message, 'Tank is too low - 20 % (limit 30 %).');
  for (const { name, tokens, state } of fired) {
    const declared = require(`../.homeycompose/flow/triggers/${files[name]}.json`).tokens;
    assert.deepEqual(Object.keys(tokens).sort(), declared.map((token) => token.name).sort(), name);
    for (const token of declared) assert.equal(typeof tokens[token.name], token.type, `${name}.${token.name}`);
    assert.deepEqual(state, { monitorId: monitor.id });
  }
});

test('a linked monitor: its runs reach the range monitor, the list, the widget and the statistics', async () => {
  const now = Date.now();
  const current = { device: live(47, now) };
  const { app } = await runtime(current);
  app.store.data.stateMonitors.p = { id: 'p', name: 'Pump' };
  const homey = { app };
  const { id } = await api.createRangeMonitor({ homey, body: { deviceId: 'd', capability: 'measure_liquid_level', linkedMonitorId: 'p' } });
  app._noteLinkedRun('other', 'started', now);
  app._noteLinkedRun('p', 'started', now + MIN);
  await current.handler(80, now + 40 * MIN, live(80, now + 40 * MIN));
  app._noteLinkedRun('p', 'finished', now + 41 * MIN);
  await app._checkRangeMonitors(now + 47 * MIN);
  const [summary] = app.getRangeMonitorsSummary('day');
  assert.deepEqual([summary.linkedName, summary.runCount, summary.usualStart, summary.usualStop], ['Pump', 1, 47, 80]);
  assert.equal(app.getRangeWidgetSummary('week').items[0].usualStart, 47);
  // A week, not today: 47 minutes from now can be tomorrow.
  assert.match(generateTextReport(id, 'week', { ...app.store.data }, 'UTC', now + 47 * MIN), /^Tank \([^)]*\): average /);

  await assert.rejects(api.updateRangeMonitor({ homey, params: { id }, body: { linkedMonitorId: 'nope' } }), /existing/);
  await api.updateRangeMonitor({ homey, params: { id }, body: { maxValue: '90' } });
  assert.equal(app.store.data.rangeMonitors[id].runs.length, 1, 'an edit that keeps the pump keeps its runs');
  delete app.store.data.stateMonitors.p;
  assert.equal(app._linkedSummary(app.store.data.rangeMonitors[id]).usualStart, null);
  await api.deleteRangeMonitor({ homey, params: { id } });
  assert.deepEqual(Object.keys(app.store.data.rangeMonitors), []);
});
