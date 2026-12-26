'use strict';
// What changes a sensor's value: the monitor learns from the runs of an air conditioner or a pump what it usually does, and
// says so once when a run does next to nothing of it. Most of these are the cases that must stay quiet.
process.env.TZ = 'UTC';
const test = require('node:test');
const assert = require('node:assert/strict');
const { noteReading, steadyValue, runStarted, runFinished, runLost, runDiscarded, settleRun, checkRun, usualEffect } = require('../lib/linked-runs');
const { fakeApp, memoryStore } = require('./helpers/fake-app');
const api = require('../api');

const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 1, 6, 0, 0);
const room = () => ({ capability: 'measure_temperature', runs: [] });

// Plays one run minute by minute: `value(minute)` is what the sensor says every five minutes (undefined: it says nothing).
function play(monitor, startedAt, value, { minutes = 180, stopAt = minutes } = {}) {
  const events = [];
  const read = (minute) => {
    const reading = value(minute);
    if (reading === undefined) return;
    noteReading(monitor, reading, startedAt + minute * MIN);
    monitor.lastSample = { temperature: reading, timestamp: startedAt + minute * MIN };
  };
  read(-10); read(-5);
  runStarted(monitor, startedAt);
  for (let minute = 1; minute <= minutes + 10; minute += 1) {
    if (minute === stopAt) runFinished(monitor, startedAt + minute * MIN);
    if (minute % 5 === 0) read(minute);
    const event = checkRun(monitor, startedAt + minute * MIN);
    if (event) events.push({ minute, ...event });
    settleRun(monitor, startedAt + minute * MIN);
  }
  return events;
}
const cooling = (from, by) => (minute) => from - by * Math.min(1, Math.max(0, minute) / 60);
const DAY = 24 * 60 * MIN;
function learned(count = 6, by = 4) {
  const monitor = room();
  for (let day = 0; day < count; day += 1) assert.deepEqual(play(monitor, T0 + day * DAY, cooling(30 + (day % 3) / 2, by)), []);
  return monitor;
}
const next = T0 + 20 * DAY;

test('it learns how much, which way and how soon from five runs, and says it is learning until then', () => {
  assert.deepEqual(usualEffect(room()), { state: 'learning', runs: 0, needed: 5 });
  assert.deepEqual(usualEffect(learned(4)), { state: 'learning', runs: 4, needed: 5 });
  const usual = usualEffect(learned());
  assert.deepEqual([usual.state, usual.minutes, usual.change.toFixed(1)], ['known', 60, '-3.7']); // the middle of three readings trails a little
});

test('a real failure: it is on and nothing changes, one alert for the whole run', () => {
  const events = play(learned(), next, () => 30);
  assert.equal(events.length, 1);
  assert.deepEqual([events[0].type, events[0].minute, events[0].change, events[0].usualChange.toFixed(1)], ['no_effect', 60, 0, '-3.7']);
  assert.equal(play(learned(), next, (minute) => 30 + minute / 200).length, 1, 'a hot day warming it a little is a failure as well');
});

test('no alert: still learning, a room already cold, too short a run, a silent sensor, heating, a weaker effect', () => {
  assert.deepEqual(play(learned(4), next, () => 30), [], 'too few runs');
  assert.deepEqual(play(learned(), next, () => 26), [], 'already where it usually brings it');
  assert.deepEqual(play(learned(), next, () => 30, { minutes: 180, stopAt: 20 }), [], 'off before the usual time');
  assert.deepEqual(play(learned(), next, (minute) => (minute <= 0 ? 30 : undefined)), [], 'the sensor said nothing since the start');
  assert.deepEqual(play(learned(), next, cooling(24, -4)), [], 'it heats');
  assert.deepEqual(play(learned(), next, cooling(30, 1.5)), [], 'less than usual is not nothing');
});

test('no alert from a value that moves on its own: without a run there is nothing to judge, and without a pattern neither', () => {
  const monitor = learned();
  for (let minute = 0; minute < 600; minute += 1) assert.equal(checkRun(monitor, next + minute * MIN), null);
  const unclear = room();
  for (let day = 0; day < 8; day += 1) assert.deepEqual(play(unclear, T0 + day * DAY, cooling(30, day % 2 ? 3 : -3)), []);
  assert.equal(usualEffect(unclear).state, 'unclear');
  assert.deepEqual(play(unclear, next, () => 30), []);
  const flat = room();
  for (let day = 0; day < 8; day += 1) play(flat, T0 + day * DAY, cooling(30, 0.2));
  assert.equal(usualEffect(flat).state, 'unclear', "a change within the sensor's own noise");
});

test('a pump filling a tank: a rise is learned too, and one absurd zero neither teaches nor alerts', () => {
  const tank = { capability: 'measure_liquid_level', unit: '%', runs: [] };
  const filling = (minute) => 45 + 35 * Math.min(1, Math.max(0, minute) / 40);
  for (let day = 0; day < 6; day += 1) assert.deepEqual(play(tank, T0 + day * DAY, (minute) => (minute === 15 || minute === 30 ? 0 : filling(minute)), { minutes: 40 }), []);
  assert.ok(usualEffect(tank).change > 10);
  const events = play(tank, next, () => 45, { minutes: 40 });
  assert.deepEqual([events.length, events[0].change], [1, 0]);
});

test('a run whose start or stop the app did not see says nothing wrong', () => {
  const monitor = learned();
  runStarted(monitor, next);
  runLost(monitor);
  settleRun(monitor, next + 5 * MIN); // soon enough to note a value, had the stop been seen
  assert.equal(monitor.runs.at(-1).endValue, null);
  runStarted(monitor, next + 60 * MIN);
  assert.equal(monitor.runs.at(-2).endValue, null);
  runStarted(monitor, next + DAY);
  assert.equal(checkRun(monitor, next + DAY + 55 * MIN), null, 'the app was off at the moment to judge');
  noteReading(monitor, 1, 5); // older than what it has
  assert.notEqual(steadyValue(monitor, next + DAY), 1);
});

test('a sensor that stops during the run: its last value is not taken for the present one', () => {
  assert.deepEqual(play(learned(), next, (minute) => (minute <= 5 ? 30 : undefined)), [], 'heard once after the start, then nothing');
  const monitor = learned();
  play(monitor, next, (minute) => (minute <= 5 ? 30 : undefined));
  assert.deepEqual(monitor.runs.at(-1).marks, { 15: null, 30: null, 60: null }, 'and it teaches nothing');
});

test('a sensor that speaks rarely is waited for: a real failure is still told, a little later', () => {
  const events = play(learned(), next, (minute) => (minute <= 0 || minute === 25 || minute === 80 ? 30 : undefined));
  assert.deepEqual(events.map(({ minute, minutes, change }) => [minute, minutes, change]), [[80, 80, 0]]);
});

test('a start told late: the value at the start is the one of then, not of the readings since', () => {
  const monitor = room();
  for (const [minute, value] of [[-10, 30], [-5, 30], [5, 24], [10, 22], [15, 20]]) noteReading(monitor, value, T0 + minute * MIN);
  runStarted(monitor, T0);
  assert.equal(monitor.runs[0].startValue, 30);
  const busy = room(); // several readings a minute: the ones of the start are still kept
  for (let second = -120; second <= 300; second += 5) noteReading(busy, second <= 0 ? 30 : 20, T0 + second * 1000);
  assert.ok(busy.recentReadings.length <= 10);
  runStarted(busy, T0);
  assert.equal(busy.runs[0].startValue, 30);
  const late = room();
  noteReading(late, 20, T0 + 5 * MIN);
  runStarted(late, T0);
  assert.equal(late.runs[0].startValue, null);
});

test('a change the other way that is too small to be heating is told too, with its real sign', () => {
  const [event] = play(learned(), next, cooling(30, -1.5));
  assert.ok(event.change > 0 && event.usualChange < 0);
});

test('a run that turned out to be none is forgotten', () => {
  const monitor = learned();
  runStarted(monitor, next);
  runDiscarded(monitor);
  assert.equal(monitor.runs.length, 6);
  runDiscarded(monitor);
  assert.equal(monitor.runs.length, 6, 'only a run that is going');
});

// The app, with a thermometer and an air conditioner.
async function runtime() {
  const handlers = {}; const unsubscribed = []; const fired = [];
  const state = { onoff: false, broken: false };
  const devices = {
    t: { id: 't', name: 'Thermometer', capabilities: ['measure_temperature'], capabilitiesObj: { measure_temperature: { value: 30 } } },
    ac: { id: 'ac', name: 'Bedroom AC', capabilities: ['onoff', 'measure_power'], capabilitiesObj: { onoff: { value: true }, measure_power: { value: 900 } } },
    lamp: { id: 'lamp', name: 'Dimmer', capabilities: ['dim'], capabilitiesObj: {} }
  };
  const app = fakeApp({
    store: await memoryStore(),
    _logEvent() {},
    inAppContext: (run) => run(),
    temperatureEngine: new (require('../lib/temperature-engine').TemperatureEngine)(),
    rangeEngine: new (require('../lib/range-engine').RangeEngine)(),
    temperatureCards: { noEffect: { trigger: async (tokens, state_) => { fired.push({ tokens, state: state_ }); } } },
    gateway: {
      getDevice: async (id) => devices[id],
      subscribeCapabilities: async (owner, id, capability, aux, handler) => {
        if (id === 'ac' && state.broken) throw new Error('not ready');
        handlers[id] = handler;
        await handler(id === 'ac' ? state.onoff : 30, T0 - MIN, devices[id]);
      },
      unsubscribeCapabilities: (owner, id) => { unsubscribed.push([owner, id]); }
    }
  });
  return { app, homey: { app }, handlers, unsubscribed, fired, state };
}

test('linked straight to a device: no limits needed, its runs are followed, and a run without effect fires the card once', async () => {
  const { app, homey, handlers, unsubscribed, fired } = await runtime();
  await assert.rejects(api.createTemperatureMonitor({ homey, body: { deviceId: 't', linkedMonitorId: 'device:lamp' } }), /turns on and off/);
  const monitor = await api.createTemperatureMonitor({ homey, body: { deviceId: 't', staleMinutes: '0', linkedMonitorId: 'device:ac' } });
  assert.deepEqual([monitor.minTemperature, monitor.maxTemperature, monitor.linkedDeviceName], [null, null, 'Bedroom AC']);
  Object.assign(monitor, { runs: learned().runs });
  await handlers.t(30, next - MIN, null);
  await handlers.ac(true, next);
  await handlers.ac(true, next + MIN); // sent again: still one run
  assert.equal(monitor.runs.length, 7);
  for (let minute = 1; minute <= 130; minute += 1) {
    if (minute % 5 === 0) await handlers.t(30, next + minute * MIN, null);
    await app._checkTemperatureMonitors(next + minute * MIN);
  }
  assert.deepEqual(app.errors, []);
  assert.equal(fired.length, 1);
  const { tokens, state } = fired[0];
  assert.deepEqual([tokens.source, tokens.temperature, tokens.change, tokens.usual_change, tokens.duration, state.monitorId], ['Bedroom AC', 30, 0, -3.67, 3600, monitor.id]);
  assert.match(tokens.message, /^Bedroom AC has been on for 1 ?h[^,]*, but Thermometer did not change as usual \(now 30 °C\)\.$/);
  const [summary] = app.getTemperatureMonitorsSummary('day');
  assert.deepEqual([summary.linkedName, summary.effect.state, summary.effect.running], ['Bedroom AC', 'known', true]);

  // An edit that keeps the link keeps what was learned; taking it away forgets it and stops listening.
  await api.updateTemperatureMonitor({ homey, params: { id: monitor.id }, body: { maxTemperature: '35', linkedMonitorId: 'device:ac' } });
  assert.equal(monitor.runs.length, 7);
  await api.updateTemperatureMonitor({ homey, params: { id: monitor.id }, body: { linkedMonitorId: '' } });
  assert.deepEqual([monitor.runs, monitor.linkedMonitorId, unsubscribed], [[], null, [[`link:${monitor.id}`, 'ac']]]);
});

test('a linked device that is not ready is tried again and never stops the sensor; deleting the monitor lets go of it', async () => {
  const { app, homey, handlers, unsubscribed, state } = await runtime();
  state.broken = true;
  const monitor = await api.createTemperatureMonitor({ homey, body: { deviceId: 't', staleMinutes: '0', linkedMonitorId: 'device:ac' } });
  assert.equal(monitor.lastSample.temperature, 30);
  assert.equal(handlers.ac, undefined);
  state.broken = false; state.onoff = true;
  await app._checkTemperatureMonitors(Date.now() + 11 * MIN);
  assert.equal(typeof handlers.ac, 'function');
  assert.deepEqual(monitor.runs, [], 'found on: when it started is not known');
  await api.deleteTemperatureMonitor({ homey, params: { id: monitor.id } });
  assert.ok(unsubscribed.some(([owner, id]) => owner === `link:${monitor.id}` && id === 'ac'));
});

test('linked to a monitor: the runs of that monitor reach a temperature monitor too, and there is only one cause', async () => {
  const { app, homey } = await runtime();
  app.store.data.monitors.a = { id: 'a', name: 'AC' };
  const monitor = await api.createTemperatureMonitor({ homey, body: { deviceId: 't', staleMinutes: '0', linkedMonitorId: 'a' } });
  app._noteLinkedRun('a', 'started', next);
  app._noteLinkedRun('b', 'started', next);
  assert.equal(monitor.runs.length, 1);
  await assert.rejects(api.updateTemperatureMonitor({ homey, params: { id: monitor.id }, body: { linkedMonitorId: 'nope' } }), /existing/);
  delete app.store.data.monitors.a;
  assert.equal(app._linkedSummary(monitor).linkedName, null);
});

test('no alert when the linked device cannot be reached or is off without having said so; its run does not count', async () => {
  for (const [change, why] of [[(ac) => { ac.available = false; }, 'dropped out'], [(ac) => { ac.capabilitiesObj.onoff = { value: false }; }, 'off, unheard'], [(ac) => { ac.capabilitiesObj.onoff = { value: null }; }, 'no value'], [(ac, app) => { app.gateway.getDevice = async () => { throw new Error('gone'); }; }, 'not readable']]) {
    const { app, homey, handlers, fired } = await runtime();
    const monitor = await api.createTemperatureMonitor({ homey, body: { deviceId: 't', staleMinutes: '0', linkedMonitorId: 'device:ac' } });
    Object.assign(monitor, { runs: learned().runs });
    await handlers.t(30, next - MIN, null);
    await handlers.ac(true, next);
    change(await app.gateway.getDevice('ac'), app);
    for (let minute = 1; minute <= 130; minute += 1) {
      if (minute % 5 === 0) await handlers.t(30, next + minute * MIN, null);
      await app._checkTemperatureMonitors(next + minute * MIN);
    }
    assert.deepEqual([fired.length, monitor.runs.length, app.errors], [0, 6, []], why);
  }
});

test('linked to a monitor: judged only while its device says it is on, now, and not during a pause that may be its end', async () => {
  const activity = { capability: 'measure_power', threshold: 100 };
  const fresh = { value: 900, age: 1 };
  for (const [why, source, power, alerts, runs] of [
    ['on', {}, fresh, 1, 7], ['a pause', { pendingStandbySince: next }, fresh, 0, 7], ['device gone', { deviceMissing: true }, fresh, 0, 6], ['not active', { state: 'STANDBY' }, fresh, 0, 6],
    ['the meter says off, unheard', {}, { value: 2, age: 1 }, 0, 6], ['the meter stopped reporting', {}, { value: 900, age: 45 }, 0, 7], ['no value at all', {}, { value: null, age: 1 }, 0, 6],
    ['two Flows say so', { mode: 'manual' }, { value: 2, age: 90 }, 1, 7]
  ]) {
    const { app, homey, handlers, fired } = await runtime();
    app.store.data.monitors.a = { id: 'a', name: 'AC', deviceId: 'ac', state: 'ACTIVE', ...activity, ...source };
    const monitor = await api.createTemperatureMonitor({ homey, body: { deviceId: 't', staleMinutes: '0', linkedMonitorId: 'a' } });
    Object.assign(monitor, { runs: learned().runs });
    await handlers.t(30, next - MIN, null);
    app._noteLinkedRun('a', 'started', next);
    const ac = await app.gateway.getDevice('ac');
    for (let minute = 1; minute <= 130; minute += 1) {
      ac.capabilitiesObj.measure_power = { value: power.value, lastUpdated: new Date(next + (minute - power.age) * MIN) };
      if (minute % 5 === 0) await handlers.t(30, next + minute * MIN, null);
      await app._checkTemperatureMonitors(next + minute * MIN);
    }
    assert.deepEqual([fired.length, monitor.runs.length, app.errors], [alerts, runs, []], why);
  }
});

test('linked to a State monitor: its own words for active are used on the value read', async () => {
  for (const [value, alerts] of [['running ', 1], ['Power Off', 0]]) {
    const { app, homey, handlers, fired } = await runtime();
    app.store.data.stateMonitors.s = { id: 's', name: 'AC', deviceId: 'ac', state: 'ACTIVE', mode: 'state', capability: 'machine_state', activeValues: ['Running'] };
    (await app.gateway.getDevice('ac')).capabilitiesObj.machine_state = { value };
    const monitor = await api.createTemperatureMonitor({ homey, body: { deviceId: 't', staleMinutes: '0', linkedMonitorId: 's' } });
    Object.assign(monitor, { runs: learned().runs });
    await handlers.t(30, next - MIN, null);
    app._noteLinkedRun('s', 'started', next);
    for (let minute = 1; minute <= 70; minute += 1) {
      if (minute % 5 === 0) await handlers.t(30, next + minute * MIN, null);
      await app._checkTemperatureMonitors(next + minute * MIN);
    }
    assert.equal(fired.length, alerts, value);
  }
});

test('a stop never heard after the last moment to judge: the run is closed, keeps what it taught and the next start counts', async () => {
  const { app, homey, handlers } = await runtime();
  const monitor = await api.createTemperatureMonitor({ homey, body: { deviceId: 't', staleMinutes: '0', linkedMonitorId: 'device:ac' } });
  await handlers.ac(false, next - 5 * MIN);
  await handlers.t(30, next - MIN, null);
  await handlers.ac(true, next);
  const ac = await app.gateway.getDevice('ac');
  for (let minute = 1; minute <= 200; minute += 1) {
    if (minute === 150) ac.capabilitiesObj.onoff.value = false; // no event
    if (minute % 5 === 0) await handlers.t(26, next + minute * MIN, null);
    await app._checkTemperatureMonitors(next + minute * MIN);
  }
  const [run] = monitor.runs;
  assert.deepEqual([run.endedAt, run.endValue, run.marks[60]], [run.startedAt, null, 26]);
  assert.equal(app._linkedSummary(monitor).effect.running, false);
  ac.capabilitiesObj.onoff.value = true;
  await handlers.ac(true, next + 300 * MIN);
  assert.equal(monitor.runs.length, 2);
});

test('the next start does not give an old stop the value of now', () => {
  const monitor = room();
  noteReading(monitor, 30, T0 - MIN);
  runStarted(monitor, T0);
  runFinished(monitor, T0 + 30 * MIN);
  noteReading(monitor, 22, T0 + 600 * MIN); // the app was off in between
  runStarted(monitor, T0 + 601 * MIN);
  assert.deepEqual([monitor.runs[0].endValue, monitor.runs[1].startValue], [null, 22]);
});

test('deleting the linked monitor clears what was learned from it', async () => {
  const { app, homey } = await runtime();
  Object.assign(app, { _lastCalibrationAttempt: new Map(), _calibrationAttempts: new Map() });
  app.store.data.monitors.a = { id: 'a', name: 'AC', deviceId: 'ac', capability: 'measure_power' };
  const monitor = await api.createTemperatureMonitor({ homey, body: { deviceId: 't', staleMinutes: '0', linkedMonitorId: 'a' } });
  monitor.runs = learned().runs;
  await app.removeMonitor(app.store.data.monitors.a);
  assert.deepEqual(monitor.runs, []);
});

test('a linked monitor deleted during a run: the run does not stay open', async () => {
  const { app, homey } = await runtime();
  app.store.data.monitors.a = { id: 'a', name: 'AC' };
  const monitor = await api.createTemperatureMonitor({ homey, body: { deviceId: 't', staleMinutes: '0', linkedMonitorId: 'a' } });
  app._noteLinkedRun('a', 'started', next);
  delete app.store.data.monitors.a;
  await app._checkTemperatureMonitors(next + MIN);
  assert.deepEqual(monitor.runs, []);
});

test('another sensor, or another device for the linked monitor: it learns again from nothing', async () => {
  const store = await memoryStore();
  store.data.temperatureMonitors.t = { id: 't', name: 'Room', capability: 'measure_temperature', linkedMonitorId: 'a', runs: learned().runs, periods: [{ kept: true }] };
  store.data.rangeMonitors.r = { id: 'r', name: 'Tank', capability: 'measure_humidity', linkedMonitorId: 'a', runs: learned().runs, periods: [] };
  const { t } = store.data.temperatureMonitors; const { r } = store.data.rangeMonitors;
  store.updateTemperatureMonitorIdentity(t, { name: 'Bedroom' });
  assert.equal(t.runs.length, 6, 'a new name keeps them');
  store.updateTemperatureMonitorIdentity(t, { device: { id: 'new', name: 'New', capabilitiesObj: {} } });
  store.updateRangeMonitorIdentity(r, { device: { id: 'new', name: 'New', capabilitiesObj: {} } });
  assert.deepEqual([t.runs, t.linkedMonitorId, t.periods.length, r.runs], [[], 'a', 1, []]);
  const app = fakeApp({ store });
  t.runs = learned().runs;
  app._forgetLinkedRuns('other');
  assert.equal(t.runs.length, 6);
  app._forgetLinkedRuns('a');
  assert.deepEqual(t.runs, []);
});
