'use strict';
// Temperature monitors: the engine's waits and silence, and how the app reads a battery sensor that may have stopped.
process.env.TZ = 'UTC';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TemperatureEngine, displayState } = require('../lib/temperature-engine');
const { temperatureStatistics, generateTextReport } = require('../lib/statistics');
const { encodeRows, decodeRows } = require('../lib/storage-format');
const { fakeApp, memoryStore } = require('./helpers/fake-app');
const api = require('../api');

const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 24, 6, 0, 0);
const engine = new TemperatureEngine();
const device = { id: 'd', name: 'Thermo' };
async function monitorWith(settings) { return (await memoryStore()).createTemperatureMonitor({ device, maxTemperature: 8, ...settings }); }
const feed = (monitor, rows) => rows.flatMap(([minute, temperature]) => engine.processSample(monitor, { temperature, timestamp: T0 + minute * MIN }));

test('a door opened for a moment does not alert; a lasting excess does, once, dated from its start', async () => {
  const monitor = await monitorWith({});
  assert.deepEqual(feed(monitor, [[0, 4], [10, 11], [20, 5], [30, 9]]), []);
  assert.deepEqual(feed(monitor, [[45, 10]]), []);
  const [event, ...rest] = feed(monitor, [[61, 12]]);
  assert.deepEqual(rest, []);
  assert.deepEqual([event.type, event.eventType, event.temperature, event.limit, event.since], ['started', 'TOO_WARM', 12, 8, T0 + 30 * MIN]);
  assert.deepEqual(feed(monitor, [[70, 13]]), []);
  const [back] = feed(monitor, [[90, 7]]);
  assert.deepEqual([back.type, back.duration, back.minTemperature, back.maxTemperature], ['normalized', 3600, 9, 13]);
  assert.equal(monitor.state, 'NORMAL');
});

test('the wait also ends with no new reading, while the last one is still recent', async () => {
  const monitor = await monitorWith({});
  feed(monitor, [[0, 9]]);
  assert.deepEqual(engine.tick(monitor, T0 + 29 * MIN), []);
  assert.equal(engine.tick(monitor, T0 + 30 * MIN)[0].type, 'started');
  assert.deepEqual(engine.tick(monitor, T0 + 31 * MIN), []);
});

test('a sensor that stops says "no reading" once, never alerts from its old value, and its silence is in no statistic', async () => {
  const monitor = await monitorWith({ maxTemperature: -12, delayMinutes: 30, staleMinutes: 20 });
  feed(monitor, [[0, -18], [10, -10]]);
  const events = [15, 31, 45, 300].flatMap((minute) => engine.tick(monitor, T0 + minute * MIN));
  assert.deepEqual(events.map((event) => event.type), ['silent']);
  assert.equal(displayState(monitor), 'NO_READING');
  assert.equal(monitor.state, 'NORMAL');
  assert.deepEqual(feed(monitor, [[400, -9]]).map((event) => event.type), ['reporting'], 'the wait starts again after the gap');
  assert.equal(displayState(monitor), 'NORMAL');
  const stats = temperatureStatistics(monitor, 'day', 'UTC', T0 + 400 * MIN);
  assert.equal(stats.outside_duration, 0);
  assert.deepEqual([stats.average_temperature, stats.min_temperature, stats.max_temperature], [-18, -18, -9]);
});

test('an average is weighted by time, and an alert still open counts', async () => {
  const monitor = await monitorWith({ delayMinutes: 0 });
  feed(monitor, [[0, 4], [50, 10], [60, 4], [61, 9]]);
  const stats = temperatureStatistics(monitor, 'day', 'UTC', T0 + 62 * MIN);
  assert.equal(stats.average_temperature, (4 * 50 + 10 * 10 + 4) / 61);
  assert.deepEqual([stats.too_warm_count, stats.outside_duration], [2, 600]);
  const data = { monitors: {}, voltageMonitors: {}, stateMonitors: {}, temperatureMonitors: { x: monitor } };
  assert.equal(generateTextReport('x', 'day', data, 'UTC', T0 + 62 * MIN), 'Thermo (today): average 5.0 °C, from 4.0 to 10.0 °C, out of range 10 min.');
});

test('limits: none is needed, a decimal comma and a blank are understood, nonsense is refused', async () => {
  const store = await memoryStore();
  assert.throws(() => store.createTemperatureMonitor({ device, maxTemperature: 'cold' }), /numbers/);
  const monitor = store.createTemperatureMonitor({ device, minTemperature: '', maxTemperature: '\u221212,5' });
  assert.deepEqual([monitor.minTemperature, monitor.maxTemperature, monitor.delayMinutes, monitor.staleMinutes], [null, -12.5, 30, 180]);
  assert.throws(() => store.updateTemperatureMonitor(monitor, { minTemperature: 0 }), /less than/);
  assert.equal(monitor.minTemperature, null);
  assert.throws(() => store.createTemperatureMonitor({ device, maxTemperature: 5 }), /already/);
  const free = store.createTemperatureMonitor({ device: { id: 'other', name: 'Room' }, minTemperature: '', maxTemperature: ' ' });
  assert.deepEqual([free.minTemperature, free.maxTemperature], [null, null]);
  assert.deepEqual(engine.processSample(free, { temperature: 60, timestamp: T0 }), []);
});

test('periods survive the compact storage, and old ones fold into one row per day without changing the numbers', async () => {
  const store = await memoryStore();
  const monitor = store.createTemperatureMonitor({ device, maxTemperature: 8 });
  feed(monitor, [[0, 4], [50, 10], [100, 4], [140, 4]]);
  assert.deepEqual(decodeRows('temperaturePeriod', JSON.parse(JSON.stringify(encodeRows('temperaturePeriod', monitor.periods)))), monitor.periods);
  const later = T0 + 10 * 24 * 60 * MIN;
  const before = temperatureStatistics(monitor, 'month', 'UTC', later);
  store.consolidateHistory('UTC', later);
  assert.equal(monitor.periods.length, 0);
  assert.equal(monitor.dailySummaries.length, 1);
  assert.deepEqual(temperatureStatistics(monitor, 'month', 'UTC', later), before);
});

const live = (temperature, reportedAt, extra = {}) => ({
  id: 'd', name: 'Thermo', capabilities: ['measure_temperature', 'measure_battery'], lastSeenAt: null, ...extra,
  capabilitiesObj: { measure_temperature: { value: temperature, lastUpdated: new Date(reportedAt) }, measure_battery: { value: 48 } }
});

async function runtime(current) {
  const fired = [];
  const card = (name) => ({ trigger: async (tokens, state) => { fired.push({ name, tokens, state }); } });
  const app = fakeApp({
    store: await memoryStore(), temperatureEngine: engine, _logEvent: () => {}, inAppContext: (fn) => Promise.resolve().then(fn),
    temperatureCards: { outOfRange: card('outOfRange'), normalized: card('normalized'), silent: card('silent') },
    gateway: {
      getDevice: async () => current.device,
      subscribeCapabilities: async (id, deviceId, capability, aux, handler) => { current.handler = handler; await handler(current.device.capabilitiesObj[capability].value, Date.now(), current.device); }
    }
  });
  return { app, fired };
}

test('at the start, the value Homey still holds keeps its own time: an old one is no reading, not a temperature of now', async () => {
  const { app, fired } = await runtime({ device: live(-1, Date.now() - 10 * 60 * MIN) });
  const monitor = await app._createTemperatureMonitor({ deviceId: 'd', maxTemperature: -12 });
  assert.deepEqual(monitor.auxiliaryCapabilities, ['measure_battery']);
  assert.deepEqual(fired.map(({ name }) => name), ['silent']);
  assert.match(fired[0].tokens.message, /no reading for 10 h.*last: -1 °C/);
  const [summary] = app.getTemperatureMonitorsSummary('day');
  assert.deepEqual([summary.state, summary.currentTemperature, summary.battery], ['NO_READING', -1, 48]);
});

test('a steady temperature is not silence while Homey still hears from the sensor', async () => {
  const now = Date.now();
  const current = { device: live(4, now - 170 * MIN) };
  const { app, fired } = await runtime(current);
  const monitor = await app._createTemperatureMonitor({ deviceId: 'd', maxTemperature: 8 });
  current.device = live(4, now - 170 * MIN, { lastSeenAt: new Date(now + 15 * MIN).toISOString() });
  await app._checkTemperatureMonitors(now + 20 * MIN);
  assert.equal(monitor.silentSince, null);
  await app._checkTemperatureMonitors(now + 400 * MIN);
  assert.deepEqual(fired.map(({ name }) => name), ['silent']);
});

test('the triggers carry the tokens their cards declare, never a null', async () => {
  const now = Date.now();
  const current = { device: live(9, now) };
  const { app, fired } = await runtime(current);
  const monitor = await app._createTemperatureMonitor({ deviceId: 'd', maxTemperature: 8, delayMinutes: 0 });
  await current.handler(5, now + MIN, live(5, now + MIN));
  await app._checkTemperatureMonitors(now + 500 * MIN);
  const files = { outOfRange: 'temperature_out_of_range', normalized: 'temperature_returned_to_normal', silent: 'temperature_sensor_silent' };
  assert.deepEqual(fired.map(({ name }) => name), Object.keys(files));
  for (const { name, tokens, state } of fired) {
    const declared = require(`../.homeycompose/flow/triggers/${files[name]}.json`).tokens;
    assert.deepEqual(Object.keys(tokens).sort(), declared.map((token) => token.name).sort(), name);
    for (const token of declared) assert.equal(typeof tokens[token.name], token.type, `${name}.${token.name}`);
    assert.deepEqual(state, { monitorId: monitor.id });
  }
});

test('the API: a rejected edit changes nothing, an accepted one is judged at once, and delete forgets the monitor', async () => {
  const { app, fired } = await runtime({ device: live(6, Date.now()) });
  app.gateway.unsubscribeCapabilities = () => {};
  const homey = { app };
  const { id } = await api.createTemperatureMonitor({ homey, body: { deviceId: 'd', capability: 'measure_temperature', maxTemperature: '8', delayMinutes: '0' } });
  await assert.rejects(api.updateTemperatureMonitor({ homey, params: { id }, body: { name: 'New', maxTemperature: 'x' } }), /numbers/);
  assert.equal(app.store.data.temperatureMonitors[id].name, 'Thermo');
  await api.updateTemperatureMonitor({ homey, params: { id }, body: { name: 'Fridge', maxTemperature: '5' } });
  assert.deepEqual(fired.map(({ name, tokens }) => [name, tokens.monitor]), [['outOfRange', 'Fridge']]);
  await api.deleteTemperatureMonitor({ homey, params: { id } });
  assert.deepEqual(Object.keys(app.store.data.temperatureMonitors), []);
});

test('a state monitor gets the words of its type of sensor, and labels typed by hand win', async () => {
  const rain = { id: 'r', name: 'Rain', capabilities: ['alarm_rain', 'alarm_contact'], capabilitiesObj: { alarm_rain: { type: 'boolean' }, alarm_contact: { type: 'boolean' } } };
  const app = fakeApp({ store: await memoryStore(), gateway: { getDevice: async () => rain }, _watchState: async () => {} });
  app.store.updateMessageSettings({ messageLanguage: 'pt' });
  const monitor = await app._createStateMonitor({ type: 'rain', deviceId: 'r', capability: 'alarm_rain' });
  assert.deepEqual([monitor.trueLabel, monitor.falseLabel, monitor.messageTemplateStarted], ['Chovendo', 'Sem chuva', 'Começou a chover (%monitor%)']);
  const door = await app._createStateMonitor({ type: 'open', deviceId: 'r', capability: 'alarm_contact', falseLabel: 'Shut' });
  assert.deepEqual([door.trueLabel, door.falseLabel, door.messageTemplateStarted], ['Aberto', 'Shut', '%monitor% agora está %label%']);
});
