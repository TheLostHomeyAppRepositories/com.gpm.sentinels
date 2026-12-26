'use strict';
// The trigger cards: every argument list starts with an "Any ..." choice that matches every monitor, group or
// watched device, and each card's tokens are the ones its JSON declares.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fakeApp: baseApp } = require('./helpers/fake-app');

function fakeApp() {
  const cards = {};
  const card = (id) => (cards[id] ||= { id, run: null, autocomplete: {}, registerRunListener(fn) { this.run = fn; return this; }, registerArgumentAutocompleteListener(arg, fn) { this.autocomplete[arg] = fn; return this; }, on(event, fn) { this.handlers = { ...this.handlers, [event]: fn }; return this; }, trigger: async () => {} });
  const app = baseApp({
    homey: { flow: { getTriggerCard: card, getConditionCard: card, getActionCard: card } },
    store: { data: { monitors: { m1: { id: 'm1', name: 'Bomba' } }, stateMonitors: { s1: { id: 's1', name: 'Porta' } }, voltageMonitors: { v1: { id: 'v1', name: 'Fase A' } }, temperatureMonitors: { t1: { id: 't1', name: 'Freezer' } }, rangeMonitors: { r1: { id: 'r1', name: 'Tank' } }, zoneMonitors: { z1: { id: 'z1', name: 'Kitchen' } }, groups: { g1: { id: 'g1', name: 'Portas', devices: [] } }, availabilityWatchdogs: { d1: { deviceId: 'd1', name: 'Sensor' } } } },
    directory: { ensure: async () => [] },
    _calibrationAttempts: new Map([['m1', 5]]), _lastCalibrationAttempt: new Map([['m1', 1]]), saved: 0,
    _voltageStatistics: () => ({ average_voltage: null, min_voltage: null, max_voltage: null, undervoltage_count: 0, undervoltage_duration: 0, overvoltage_count: 0, overvoltage_duration: 0 })
  });
  app.store.save = async () => { app.saved += 1; };
  for (const key of ['cards', 'stateCards', 'voltageCards', 'temperatureCards', 'rangeCards', 'zoneCards', 'groupCards', 'availabilityCards']) app[key] = new Proxy({}, { get: (_, name) => card(`${key}.${String(name)}`) });
  app._registerFlowCards();
  cards.app = app;
  return cards;
}

const filtered = [
  ['cards.started', 'monitor', 'm1', 'monitorId', 'Any activity monitor in Sentinels'],
  ['cards.finished', 'monitor', 'm1', 'monitorId', 'Any activity monitor in Sentinels'],
  ['cards.calibrated', 'monitor', 'm1', 'monitorId', 'Any activity monitor in Sentinels'],
  ['stateCards.started', 'monitor', 's1', 'monitorId', 'Any state monitor in Sentinels'],
  ['voltageCards.normalized', 'monitor', 'v1', 'monitorId', 'Any voltage monitor in Sentinels'],
  ['groupCards.mismatchDetected', 'group', 'g1', 'groupId', 'Any group in Sentinels'],
  ['availabilityCards.batteryLow', 'device', 'd1', 'deviceId', 'Any watched device in Sentinels'],
  ['stateCards.finished', 'monitor', 's1', 'monitorId', 'Any state monitor in Sentinels'],
  ['voltageCards.undervoltage', 'monitor', 'v1', 'monitorId', 'Any voltage monitor in Sentinels'],
  ['voltageCards.overvoltage', 'monitor', 'v1', 'monitorId', 'Any voltage monitor in Sentinels'],
  ['temperatureCards.outOfRange', 'monitor', 't1', 'monitorId', 'Any temperature monitor in Sentinels'],
  ['temperatureCards.normalized', 'monitor', 't1', 'monitorId', 'Any temperature monitor in Sentinels'],
  ['temperatureCards.silent', 'monitor', 't1', 'monitorId', 'Any temperature monitor in Sentinels'],
  ['rangeCards.outOfRange', 'monitor', 'r1', 'monitorId', 'Any range monitor in Sentinels'],
  ['rangeCards.normalized', 'monitor', 'r1', 'monitorId', 'Any range monitor in Sentinels'],
  ['rangeCards.silent', 'monitor', 'r1', 'monitorId', 'Any range monitor in Sentinels'],
  ['zoneCards.energyAbove', 'monitor', 'z1', 'monitorId', 'Any zone monitor in Sentinels'],
  ['groupCards.matchedAgain', 'group', 'g1', 'groupId', 'Any group in Sentinels'],
  ['availabilityCards.unavailable', 'device', 'd1', 'deviceId', 'Any watched device in Sentinels'],
  ['availabilityCards.available', 'device', 'd1', 'deviceId', 'Any watched device in Sentinels'],
  ['availabilityCards.batteryOk', 'device', 'd1', 'deviceId', 'Any watched device in Sentinels']
];

test('every filtered trigger offers "Any ..." first, which runs for every one, while a picked one runs only for itself', async () => {
  const cards = fakeApp();
  for (const [id, arg, ownId, stateKey, label] of filtered) {
    const card = cards[id];
    const list = await card.autocomplete[arg]('');
    assert.equal(list[0].name, label, id);
    assert.equal(list.length, 2, id);
    const any = { [arg]: list[0] };
    const own = { [arg]: list[1] };
    assert.equal(await card.run(any, { [stateKey]: ownId }), true, id);
    assert.equal(await card.run(any, { [stateKey]: 'other' }), true, id);
    assert.equal(await card.run(own, { [stateKey]: ownId }), true, id);
    assert.equal(await card.run(own, { [stateKey]: 'other' }), false, id);
  }
  const cycles = cards['cards.cyclesReached'];
  const anyMonitor = (await cycles.autocomplete.monitor(''))[0];
  assert.equal(await cycles.run({ monitor: anyMonitor, cycles: 3 }, { monitorId: 'x', cycleCount: 3 }), true);
  assert.equal(await cycles.run({ monitor: anyMonitor, cycles: 3 }, { monitorId: 'x', cycleCount: 2 }), false);
  const long = cards['cards.unusuallyLong'];
  assert.equal(await long.run({ monitor: anyMonitor, multiplier: 2 }, { monitorId: 'x', ratio: 2.5 }), true);
  assert.equal(await long.run({ monitor: anyMonitor, multiplier: 2 }, { monitorId: 'x', ratio: 1.5 }), false);
});

test('"not as usual" lists only the monitors with an appliance, and "Any" says how many it covers', async () => {
  const cards = fakeApp();
  const { data } = cards.app.store;
  for (const [id, collection] of [['temperatureCards.noEffect', 'temperatureMonitors'], ['rangeCards.noEffect', 'rangeMonitors']]) {
    const list = () => cards[id].autocomplete.monitor('');
    assert.deepEqual((await list()).map((item) => [item.name, item.description]), [['Any monitor with an appliance', '0 now, and any you add later']]);
    data[collection].x = { id: 'x', name: 'Bedroom', deviceName: 'Thermo', linkedMonitorId: 'device:ac' };
    assert.deepEqual((await list()).map((item) => [item.name, item.description]), [['Any monitor with an appliance', '1 now, and any you add later'], ['Bedroom', 'Thermo']]);
    assert.equal(await cards[id].run({ monitor: (await list())[0] }, { monitorId: 'x' }), true);
  }
});

test('names with commas choose several, and the card runs for each of them only', async () => {
  const cards = fakeApp();
  const { voltageMonitors } = cards.app.store.data;
  voltageMonitors.v2 = { id: 'v2', name: 'Fase B' };
  voltageMonitors.v3 = { id: 'v3', name: 'Fase C' };
  voltageMonitors.v4 = { id: 'v4', name: 'Fase A, reserva' };
  const card = cards['voltageCards.overvoltage'];
  const names = async (query) => (await card.autocomplete.monitor(query)).map((item) => item.name);
  assert.deepEqual(await names('fase a,'), ['Fase A, Fase B', 'Fase A, Fase C', 'Fase A, Fase A, reserva']);
  assert.deepEqual(await names('Fase A , fase b, '), ['Fase A, Fase B', 'Fase A, Fase B, Fase C', 'Fase A, Fase B, Fase A, reserva']);
  assert.deepEqual(await names('Fase A, reserva, c'), ['Fase A, reserva, Fase C']);
  assert.deepEqual(await names('Fase X, Fase B'), []);
  assert.deepEqual(await names('Fase A, x'), []);
  const [both] = await card.autocomplete.monitor('Fase A, Fase B, ');
  assert.equal(both.description, '2 chosen');
  assert.deepEqual(both.data, { ids: ['v1', 'v2'] });
  for (const [id, runs] of [['v1', true], ['v2', true], ['v3', false]]) assert.equal(await card.run({ monitor: both }, { monitorId: id }), runs, id);
});

test('a search that does not match "Any" leaves it out', async () => {
  const cards = fakeApp();
  const list = await cards['cards.started'].autocomplete.monitor('bomba');
  assert.deepEqual(list.map((item) => item.name), ['Bomba']);
});

test('every event trigger declares timestamp and time, and every filtered one says how to pick all', () => {
  const dir = path.join(__dirname, '..', '.homeycompose', 'flow', 'triggers');
  for (const file of fs.readdirSync(dir)) {
    const card = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const names = card.tokens.map((token) => token.name);
    assert.ok(names.includes('timestamp') && names.includes('time'), `${file} lacks timestamp/time`);
    for (const arg of card.args || []) if (arg.type === 'autocomplete') assert.match(arg.hint.en, /Any /, file);
  }
});

test('Recalibrate starts afresh, and refuses a manual monitor', async () => {
  const cards = fakeApp();
  const { app } = cards;
  await cards.calibrate_threshold.run({ monitor: { id: 'm1' } });
  assert.equal(app.store.data.monitors.m1.calibrating, true);
  assert.equal(app._calibrationAttempts.has('m1'), false);
  app.store.data.monitors.m1.mode = 'manual';
  await assert.rejects(cards.calibrate_threshold.run({ monitor: { id: 'm1' } }), /no threshold/);
});

test('voltage statistics never hand a null to a number token', async () => {
  const cards = fakeApp();
  const result = await cards.get_voltage_statistics.run({ monitor: { id: 'v1' }, period: 'day' });
  for (const value of Object.values(result)) assert.equal(typeof value, 'number');
});

test('a state monitor also fires the cycle triggers, and "running longer than" accepts it', async () => {
  const fired = [];
  const recorder = (name) => ({ trigger: async (tokens, filter) => { fired.push([name, tokens, filter]); } });
  const door = { id: 's1', name: 'Porta', deviceName: 'Sensor', falseLabel: 'Closed', trueLabel: 'Open', messageTemplateFinished: '', state: 'STANDBY' };
  const app = baseApp({
    stateCards: { started: recorder('state_started'), finished: recorder('state_finished') },
    cards: { cyclesReached: recorder('cycles_reached'), unusuallyLong: recorder('unusually_long') },
    store: { data: { rangeMonitors: {} } }, _stateStatistics: () => ({ cycle_count: 5, energy: 0 }), _medianCycleDuration: () => 60,
    _logEvent() {}
  });
  await app._handleStateEvents(door, [{ type: 'finished', timestamp: Date.UTC(2026, 10, 1), duration: 600, duration_human: '10 min' }]);
  assert.deepEqual(fired.map(([name]) => name), ['state_finished', 'cycles_reached', 'unusually_long']);
  assert.deepEqual(fired[1][2], { monitorId: 's1', cycleCount: 5 });
  assert.equal(fired[2][2].ratio, 10);

  const cards = fakeApp();
  cards.app.store.data.stateMonitors.s1 = { id: 's1', name: 'Porta', state: 'ACTIVE', activeSince: Date.now() - 11 * 60000 };
  assert.equal(await cards.activity_running_longer_than.run({ monitor: { id: 's1' }, minutes: 10 }), true);
  const list = await cards.activity_running_longer_than.autocomplete.monitor('');
  assert.deepEqual(list.map((item) => item.name).sort(), ['Bomba', 'Porta']);
});

test('"has a reading in the last minutes" works for every kind of monitor', async () => {
  const cards = fakeApp();
  const { data } = cards.app.store;
  data.voltageMonitors.v1.lastSample = { voltage: 230, timestamp: Date.now() - 5 * 60000 };
  data.monitors.m1.lastSample = { power: 0, timestamp: Date.now() - 90 * 60000 };
  const run = (id, minutes) => cards.monitor_has_recent_reading.run({ monitor: { id }, minutes });
  assert.equal(await run('v1', 10), true);
  assert.equal(await run('m1', 60), false);
  assert.equal(await run('s1', 60), false); // never had one
  await assert.rejects(run('nope', 60), /not found/);
});

test('"battery OK again" offers Any watched device like the other availability triggers', async () => {
  const cards = fakeApp();
  const list = await cards['availabilityCards.batteryOk'].autocomplete.device('');
  assert.equal(list[0].name, 'Any watched device in Sentinels');
});

test('one "Monitor is active" and one "Reset monitor statistics" serve every kind', async () => {
  const cards = fakeApp();
  const { app } = cards;
  app.store.data.stateMonitors.s1.state = 'ACTIVE';
  assert.equal(await cards.is_monitor_active.run({ monitor: { id: 's1' } }), true);
  assert.equal(await cards.is_monitor_active.run({ monitor: { id: 'm1' } }), false);
  const reset = [];
  app.resetMonitorStats = async (m) => reset.push(m.id);
  app.resetStateMonitorStats = async (m) => reset.push(m.id);
  app.resetVoltageMonitorStats = async (m) => reset.push(m.id);
  for (const id of ['m1', 's1', 'v1']) await cards.reset_monitor.run({ monitor: { id } });
  assert.deepEqual(reset, ['m1', 's1', 'v1']);
  await assert.rejects(cards.reset_monitor.run({ monitor: { id: 'x' } }), /not found/);
});

test('the usage pattern of a state monitor reports no peak power, since its "power" is only its on/off value', async () => {
  const cards = fakeApp();
  const pattern = (id) => ({ id, enough: true, cycleCount: 10, peakPowerHour: 20, peakPowerHourLabel: '20:00-21:00', peakPower: 1, totalEnergy: 0 });
  cards.app.getUsagePattern = (monitor) => pattern(monitor.id);
  const state = await cards.get_usage_pattern.run({ monitor: { id: 's1' }, period: 'month' });
  assert.equal(state.peak_power, 0);
  assert.equal(state.peak_power_hour, -1);
  assert.equal(state.peak_power_hour_label, '');
  const activity = await cards.get_usage_pattern.run({ monitor: { id: 'm1' }, period: 'month' });
  assert.equal(activity.peak_power, 1);
  assert.equal(activity.peak_power_hour, 20);
});

test('the detailed log shows a long text token by its length, not its contents', async () => {
  const lines = [];
  const cards = fakeApp();
  Object.assign(cards.app, { _debug: (build) => lines.push(build()), _summarizeArgs: () => ({}) });
  cards.app.store.data.big = 'x'.repeat(2000);
  await cards.export_data.run({});
  const logged = lines.find((line) => line[0] === '[action] export_data ok')[1];
  assert.match(logged.json, /^<\d+ characters>$/);
  assert.equal(typeof logged.size_bytes, 'number');
});

test('a group member whose name ends in a space does not leave a space before the full stop', () => {
  const { evaluateGroup } = require('../lib/groups');
  const group = { name: 'Portas', type: 'contact', expectedState: false, conjunction: 'e', devices: [{ id: 'a', name: 'Porta ' }, { id: 'b', name: 'Janela' }], messageTemplateOne: '%items% está aberta.', messageTemplateMany: 'Abertas: %items%.', messageTemplateZero: 'Tudo fechado.' };
  const open = { capabilitiesObj: { alarm_contact: { value: true } } };
  const result = evaluateGroup(group, [{ name: 'Porta ', ...open }, { name: 'Janela', ...open }]);
  assert.equal(result.message, 'Abertas: Porta e Janela.');
  assert.equal(result.mismatchList, 'Porta\nJanela');
});

test('"still running" sets one timer per multiplier at start + N x the usual cycle, and fires only if that cycle is still on', async () => {
  const timers = []; const fired = [];
  const since = Date.now() - 10 * 60000; // started 10 min ago, usual cycle 50 min
  const pump = { id: 'm1', name: 'Bomba', deviceName: 'Tomada', state: 'ACTIVE', activeSince: since };
  const flows = [{ monitor: { id: '*' }, multiplier: 2 }, { monitor: { id: 'm1' }, multiplier: 2 }, { monitor: { id: 'other' }, multiplier: 3 }, { monitor: { id: 'm1' }, multiplier: 1.5 }];
  const app = baseApp({
    store: { data: { monitors: { m1: pump }, stateMonitors: {} } },
    cards: { stillRunning: { getArgumentValues: async () => flows, trigger: async (tokens, state) => { fired.push([tokens, state]); } } },
    homey: { setTimeout: (fn, ms) => timers.push({ fn, ms }) },
    _medianCycleDuration: () => 3000, _logEvent() {},
    _defaultWording: () => require('../lib/wording').wordingFor('pt')
  });
  await app._scheduleOverrunChecks(pump);
  await app._scheduleOverrunChecks(pump); // watched again: no duplicate timers
  assert.equal(timers.length, 2);
  const minutes = timers.map((timer) => Math.round(timer.ms / 60000)).sort((a, b) => a - b);
  assert.deepEqual(minutes, [65, 90]); // 1.5 x 50 - 10 and 2 x 50 - 10

  timers[0].fn(); await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fired.length, 1);
  assert.equal(fired[0][1].monitorId, 'm1');
  assert.equal(fired[0][0].median_duration_human, '50 min');
  assert.match(fired[0][0].message, /^Bomba continua ativo há \d+ min \(o normal é 50 min\)\.$/);

  pump.state = 'STANDBY'; // the cycle ended before the second timer
  timers[1].fn(); await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fired.length, 1);
});

test('"still running" runs only the Flows whose multiplier matches the timer that went off', async () => {
  const cards = fakeApp();
  const card = cards['cards.stillRunning'];
  const any = (await card.autocomplete.monitor(''))[0];
  assert.equal(await card.run({ monitor: any, multiplier: 2 }, { monitorId: 'm1', multiplier: 2 }), true);
  assert.equal(await card.run({ monitor: any, multiplier: 3 }, { monitorId: 'm1', multiplier: 2 }), false);
});

test('a Flow using "still running" that changes sets the timers for the cycles already running', async () => {
  const cards = fakeApp();
  const seen = [];
  cards.app._scheduleOverrunChecks = async (monitor) => { seen.push(monitor.id); };
  cards['cards.stillRunning'].handlers.update();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(seen.sort(), ['m1', 's1']);
});

test('a state monitor whose device reports power keeps its real peak power in the usage pattern', async () => {
  const cards = fakeApp();
  cards.app.store.data.stateMonitors.s1.auxiliaryCapabilities = ['measure_power'];
  cards.app.getUsagePattern = (monitor) => ({ id: monitor.id, enough: true, cycleCount: 10, peakPowerHour: 20, peakPowerHourLabel: '20:00-21:00', peakPower: 1800, totalEnergy: 3 });
  const result = await cards.get_usage_pattern.run({ monitor: { id: 's1' }, period: 'month' });
  assert.equal(result.peak_power, 1800);
  assert.equal(result.peak_power_hour, 20);
});

test('the merged cards replace the old per-kind ones in the manifest', () => {
  const manifest = require('../app.json');
  const ids = [...manifest.flow.triggers, ...manifest.flow.conditions, ...manifest.flow.actions].map((card) => card.id);
  for (const gone of ['is_active', 'is_state_active', 'is_voltage_normal', 'reset_activity_monitor', 'reset_state_monitor', 'reset_voltage_monitor']) assert.ok(!ids.includes(gone), gone);
  for (const kept of ['is_monitor_active', 'reset_monitor', 'activity_still_running_long', 'device_battery_ok', 'monitor_has_recent_reading']) assert.ok(ids.includes(kept), kept);
});

test('"still running" reads no history when no Flow uses the card', async () => {
  let statsRead = 0;
  const app = baseApp({
    cards: { stillRunning: { getArgumentValues: async () => [] } },
    homey: { setTimeout() { throw new Error('no timer expected'); } },
    _medianCycleDuration: () => { statsRead += 1; return 3000; }
  });
  await app._scheduleOverrunChecks({ id: 'm1', state: 'ACTIVE', activeSince: Date.now() });
  assert.equal(statsRead, 0);
});

test('the "Any ..." choice follows the Homey language, and stays English where there is no translation', async () => {
  const de = require('../locales/de.json').anyChoice;
  const cards = fakeApp();
  cards.app.homey.__ = (key, values) => (de[key.split('.')[1]] || key).replace('__count__', values?.count);
  const [any] = await cards['stateCards.started'].autocomplete.monitor('');
  assert.equal(any.name, 'Jeder Zustandsmonitor in Sentinels');
  assert.equal(any.description, '1 jetzt, und alle, die du später hinzufügst');
  assert.equal(any.data.id, '*');
  cards.app.homey.__ = (key) => key;
  assert.equal((await cards['stateCards.started'].autocomplete.monitor(''))[0].name, 'Any state monitor in Sentinels');
});
