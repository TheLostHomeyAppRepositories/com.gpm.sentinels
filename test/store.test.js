'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const SentinelStore = require('../lib/store');

function fakeSettings() { const data = {}; return { get: (key) => data[key], set: async (key, value) => { data[key] = value; } }; }

test('resetMonitor wipes cycles/periods/totals/live state but keeps device, capability, threshold and name', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Freezer' }, threshold: 50, continuityMinutes: 5 });
  monitor.cycles = [{ startedAt: 0, endedAt: 1000, duration: 1 }];
  monitor.periods = [{ startedAt: 0, endedAt: 1000, state: 'ACTIVE', seconds: 1 }];
  monitor.totals = { cycleCount: 3, activeSeconds: 900, standbySeconds: 100, activeEnergy: 1.2, standbyEnergy: 0.1 };
  monitor.state = 'ACTIVE'; monitor.activeSince = 500; monitor.lastSample = { power: 999, timestamp: 500 };
  store.resetMonitor(monitor);
  assert.deepEqual(monitor.cycles, []);
  assert.deepEqual(monitor.periods, []);
  assert.equal(monitor.totals.cycleCount, 0);
  assert.equal(monitor.state, 'STANDBY');
  assert.equal(monitor.activeSince, null);
  assert.equal(monitor.lastSample, null);
  // configuration untouched
  assert.equal(monitor.deviceId, 'dev-1');
  assert.equal(monitor.threshold, 50);
  assert.equal(monitor.continuityMinutes, 5);
  assert.equal(monitor.name, 'Freezer');
});

test('resetVoltageMonitor wipes periods/events/live state but keeps range and message templates', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130 });
  store.updateVoltageMonitor(monitor, { messageTemplateUndervoltage: '%monitor% low' });
  monitor.periods = [{ startedAt: 0, endedAt: 1000, voltage: 999 }];
  monitor.events = [{ type: 'UNDERVOLTAGE', startedAt: 0, endedAt: 1000, duration: 1 }];
  monitor.state = 'UNDERVOLTAGE'; monitor.eventSince = 0; monitor.lastSample = { voltage: 999, timestamp: 0 };
  store.resetVoltageMonitor(monitor);
  assert.deepEqual(monitor.periods, []);
  assert.deepEqual(monitor.events, []);
  assert.equal(monitor.state, 'NORMAL');
  assert.equal(monitor.eventSince, null);
  assert.equal(monitor.lastSample, null);
  // configuration untouched
  assert.equal(monitor.minVoltage, 110);
  assert.equal(monitor.maxVoltage, 130);
  assert.equal(monitor.messageTemplateUndervoltage, '%monitor% low');
});

test('creates a monitor with a custom capability, defaulting to measure_power', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Bomba' }, threshold: 100 });
  assert.equal(monitor.capability, 'measure_power');
  const other = store.createMonitor({ device: { id: 'dev-2', name: 'Freezer' }, threshold: 50, capability: 'measure_current' });
  assert.equal(other.capability, 'measure_current');
});

test('createMonitor without a threshold falls back to DEFAULT_ACTIVITY_THRESHOLD and flags the monitor as calibrating', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Forno' } });
  assert.equal(monitor.threshold, 40);
  assert.equal(monitor.calibrating, true);
});

test('createMonitor with an explicit threshold is not flagged as calibrating', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Bomba' }, threshold: 100 });
  assert.equal(monitor.threshold, 100);
  assert.equal(monitor.calibrating, false);
});

test('upsertMonitor re-run without a threshold does not reset an already-calibrated monitor back to calibrating', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const { monitor: created } = store.upsertMonitor({ device: { id: 'dev-1', name: 'Forno' } });
  assert.equal(created.calibrating, true);
  created.threshold = 250;
  created.calibrating = false; // simulates _maybeAutoCalibrate finding a real value
  const { monitor: updated, created: wasCreatedAgain } = store.upsertMonitor({ device: { id: 'dev-1', name: 'Forno' } });
  assert.equal(wasCreatedAgain, false);
  assert.equal(updated.threshold, 250);
  assert.equal(updated.calibrating, false);
});

test('activity monitor message templates come pre-filled with a working default, editable via updateMonitorMessages', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Bomba' }, threshold: 100 });
  assert.match(monitor.messageTemplateStarted, /%monitor%/);
  assert.match(monitor.messageTemplateFinished, /%monitor%/);
  store.updateMonitorMessages(monitor, { messageTemplateFinished: '%monitor% desligou %count% vezes hoje' });
  assert.equal(monitor.messageTemplateFinished, '%monitor% desligou %count% vezes hoje');
  assert.equal(monitor.threshold, 100); // untouched by a messages-only update
});

test('state monitor message templates come pre-filled with a working default, editable via updateStateMonitorMessages', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createStateMonitor({ device: { id: 'dev-1', name: 'Garage door' }, capability: 'alarm_contact' });
  assert.match(monitor.messageTemplateStarted, /%monitor%/);
  assert.match(monitor.messageTemplateFinished, /%monitor%/);
  store.updateStateMonitorMessages(monitor, { messageTemplateStarted: '%monitor% is now %label%' });
  assert.equal(monitor.messageTemplateStarted, '%monitor% is now %label%');
});

test('upsertManualMonitor creates a mode "manual" monitor with no threshold, and reuses it on a second call for the same device', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const { monitor: first, created: firstCreated } = store.upsertManualMonitor({ device: { id: 'dev-1', name: 'Bomba' } });
  assert.equal(firstCreated, true);
  assert.equal(first.mode, 'manual');
  assert.equal(first.threshold, null);
  assert.equal(first.capability, 'measure_power');
  const { monitor: second, created: secondCreated } = store.upsertManualMonitor({ device: { id: 'dev-1', name: 'Bomba' } });
  assert.equal(secondCreated, false);
  assert.equal(first, second);
});

test('upsertManualMonitor adopting a pre-existing threshold monitor forces it into mode "manual"', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const thresholdMonitor = store.createMonitor({ device: { id: 'dev-1', name: 'Poço' }, threshold: 50 });
  assert.equal(thresholdMonitor.mode, undefined);
  const { monitor: adopted, created } = store.upsertManualMonitor({ device: { id: 'dev-1', name: 'Poço' }, name: 'Bomba Hidraulica' });
  assert.equal(created, false);
  assert.equal(adopted.id, thresholdMonitor.id);
  assert.equal(adopted.mode, 'manual');
  assert.equal(adopted.threshold, null);
  assert.equal(adopted.name, 'Bomba Hidraulica');
});

test('allows a device to be monitored on two different capabilities but not the same one twice', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  store.createMonitor({ device: { id: 'dev-1', name: 'Poço' }, threshold: 100, capability: 'measure_power' });
  assert.doesNotThrow(() => store.createMonitor({ device: { id: 'dev-1', name: 'Poço' }, threshold: 5, capability: 'measure_current' }));
  assert.throws(() => store.createMonitor({ device: { id: 'dev-1', name: 'Poço' }, threshold: 200, capability: 'measure_power' }));
});

test('stores minConfirmationSeconds and rejects a negative value', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Freezer' }, threshold: 50, minConfirmationSeconds: 30 });
  assert.equal(monitor.minConfirmationSeconds, 30);
  assert.throws(() => store.createMonitor({ device: { id: 'dev-2', name: 'Bomba' }, threshold: 50, minConfirmationSeconds: -1 }));
});

test('upsertMonitor updates the threshold and minConfirmationSeconds in place instead of throwing on a duplicate', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const { monitor: created, created: wasCreated } = store.upsertMonitor({ device: { id: 'dev-1', name: 'Freezer' }, threshold: 50, minConfirmationSeconds: 10 });
  assert.equal(wasCreated, true);
  const { monitor: updated, created: wasCreatedAgain } = store.upsertMonitor({ device: { id: 'dev-1', name: 'Freezer' }, threshold: 80, minConfirmationSeconds: 20 });
  assert.equal(wasCreatedAgain, false);
  assert.equal(updated.id, created.id);
  assert.equal(updated.threshold, 80);
  assert.equal(updated.minConfirmationSeconds, 20);
});

test('upsertMonitor adopting a pre-existing manual monitor puts it back into threshold mode', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const { monitor: manual } = store.upsertManualMonitor({ device: { id: 'dev-1', name: 'Poço' } });
  assert.equal(manual.mode, 'manual');
  const { monitor: adopted, created } = store.upsertMonitor({ device: { id: 'dev-1', name: 'Poço' }, threshold: 50 });
  assert.equal(created, false);
  assert.equal(adopted.id, manual.id);
  assert.equal(adopted.mode, undefined);
  assert.equal(adopted.threshold, 50);
});

test('creates a group with an initial device list and rejects a group without a name', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const group = store.createGroup({ name: 'Portas', type: 'contact', expectedState: false, devices: [{ id: 'd1', name: 'Porta 1' }, { id: 'd2', name: 'Porta 2' }] });
  assert.equal(group.devices.length, 2);
  assert.equal(group.expectedState, false);
  assert.throws(() => store.createGroup({ name: '  ', type: 'contact' }));
});

test('updates group metadata and replaces its device membership', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const group = store.createGroup({ name: 'Luzes', type: 'light', expectedState: true, devices: [{ id: 'd1', name: 'Luz 1' }, { id: 'd2', name: 'Luz 2' }] });
  store.updateGroup(group, { name: 'Luzes Externas', expectedState: false });
  assert.equal(group.name, 'Luzes Externas');
  assert.equal(group.expectedState, false);
  store.setGroupDevices(group, [{ id: 'd3', name: 'Luz 3' }]);
  assert.deepEqual(group.devices, [{ id: 'd3', name: 'Luz 3' }]);
});

test('updateGroup applies a type change — confirmed bug: api.js/store.js previously silently dropped it', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const group = store.createGroup({ name: 'Tomadas', type: 'light', expectedState: true, devices: [{ id: 'd1', name: 'A' }, { id: 'd2', name: 'B' }] });
  store.updateGroup(group, { type: 'switch' });
  assert.equal(group.type, 'switch');
});

test('updateGroup rejects an unknown group type', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const group = store.createGroup({ name: 'Tomadas', type: 'light', expectedState: true, devices: [{ id: 'd1', name: 'A' }, { id: 'd2', name: 'B' }] });
  assert.throws(() => store.updateGroup(group, { type: 'not-a-real-type' }), /Unknown group type/);
  assert.equal(group.type, 'light');
});

test('updateGroup validates before mutating and resets type-dependent state on a type change', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const group = store.createGroup({ name: 'Tomadas', type: 'light', expectedState: true, devices: [{ id: 'd1', name: 'A' }, { id: 'd2', name: 'B' }] });
  group.mismatchSince = 123;
  group.dailySummaries = [{ date: '2026-01-01', mismatchSeconds: 60, checkCount: 1 }];
  assert.throws(() => store.updateGroup(group, { name: 'Novo', type: 'not-a-real-type' }), /Unknown group type/);
  assert.equal(group.name, 'Tomadas');
  assert.throws(() => store.updateGroup(group, { name: '  ', type: 'switch' }));
  assert.equal(group.type, 'light');
  store.updateGroup(group, { type: 'light' });
  assert.equal(group.mismatchSince, 123);
  store.updateGroup(group, { type: 'switch' });
  assert.equal(group.mismatchSince, null);
  assert.deepEqual(group.dailySummaries, []);
});

test('updateMonitorSettings edits only provided fields and applies nothing when one is invalid', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Freezer' }, threshold: 50, continuityMinutes: 5, minConfirmationSeconds: 10 });
  monitor.calibrating = true;
  store.updateMonitorSettings(monitor, { continuityMinutes: '7' });
  assert.equal(monitor.continuityMinutes, 7);
  assert.equal(monitor.threshold, 50);
  assert.equal(monitor.calibrating, true);
  assert.throws(() => store.updateMonitorSettings(monitor, { threshold: '80', continuityMinutes: 'abc' }), /continuity/);
  assert.equal(monitor.threshold, 50);
  assert.equal(monitor.calibrating, true);
  store.updateMonitorSettings(monitor, { threshold: '80', minConfirmationSeconds: '' });
  assert.equal(monitor.threshold, 80);
  assert.equal(monitor.calibrating, false);
  assert.equal(monitor.minConfirmationSeconds, 10);
});

test('updateVoltageMonitor only restarts the stabilization window when its length changes', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130, stabilizationMinutes: 5 });
  monitor.stabilizedAt = 0;
  store.updateVoltageMonitor(monitor, { minVoltage: 115, stabilizationMinutes: '5' });
  assert.equal(monitor.stabilizedAt, 0);
  store.updateVoltageMonitor(monitor, { stabilizationMinutes: '10' });
  assert.ok(monitor.stabilizedAt > Date.now());
  assert.equal(monitor.stabilizationMinutes, 10);
  const before = { min: monitor.minVoltage, stabilizedAt: monitor.stabilizedAt };
  assert.throws(() => store.updateVoltageMonitor(monitor, { minVoltage: 100, stabilizationMinutes: 'abc' }));
  assert.equal(monitor.minVoltage, before.min);
  assert.equal(monitor.stabilizedAt, before.stabilizedAt);
});

test('updateStateMonitor edits labels and active values in place without a device lookup', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const boolMonitor = store.createStateMonitor({ device: { id: 'dev-1', name: 'Door' }, capability: 'alarm_contact', trueLabel: 'Open', falseLabel: 'Closed' });
  store.updateStateMonitor(boolMonitor, { trueLabel: 'Aberta', falseLabel: '', activeValues: '' });
  assert.equal(boolMonitor.trueLabel, 'Aberta');
  assert.equal(boolMonitor.falseLabel, 'False');
  assert.equal(boolMonitor.activeValues, null);
  const enumMonitor = store.createStateMonitor({ device: { id: 'dev-2', name: 'Washer' }, capability: 'washer_state', activeValues: ['Running'] });
  store.updateStateMonitor(enumMonitor, { activeValues: 'Running, Rinse' });
  assert.deepEqual(enumMonitor.activeValues, ['Running', 'Rinse']);
  assert.throws(() => store.updateStateMonitor(enumMonitor, { trueLabel: 'X', activeValues: ' , ' }), /multiple states/);
  assert.equal(enumMonitor.trueLabel, 'True');
});

test('deletes a group', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const group = store.createGroup({ name: 'Portas', type: 'contact', expectedState: false, devices: [{ id: 'd1' }, { id: 'd2' }] });
  store.deleteGroup(group.id);
  assert.equal(store.data.groups[group.id], undefined);
});

test('creates a voltage monitor, defaulting to measure_voltage, and rejects an inverted range', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130 });
  assert.equal(monitor.capability, 'measure_voltage');
  assert.ok(monitor.stabilizedAt > Date.now());
  assert.throws(() => store.createVoltageMonitor({ device: { id: 'dev-2', name: 'X' }, minVoltage: 130, maxVoltage: 110 }));
});

test('updates a voltage monitor range and rejects an inverted update', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130 });
  store.updateVoltageMonitor(monitor, { minVoltage: 115 });
  assert.equal(monitor.minVoltage, 115);
  assert.equal(monitor.maxVoltage, 130);
  assert.throws(() => store.updateVoltageMonitor(monitor, { maxVoltage: 100 }));
});

test('voltage monitor message templates default to real wording and can be updated independently of the range', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130 });
  assert.equal(monitor.messageTemplateUndervoltage, '%monitor% is in undervoltage - %voltage% V.');
  assert.equal(monitor.messageTemplateOvervoltage, '%monitor% is in overvoltage - %voltage% V.');
  assert.equal(monitor.messageTemplateNormalized, '%monitor% normalized after %duration_human% (min %min_voltage% V, max %max_voltage% V).');
  store.updateVoltageMonitor(monitor, { messageTemplateUndervoltage: '%monitor% low: %voltage% V' });
  assert.equal(monitor.messageTemplateUndervoltage, '%monitor% low: %voltage% V');
  assert.equal(monitor.minVoltage, 110); // untouched by a messages-only update
});

test('creates a voltage monitor with auxiliaryCapabilities and message-template overrides, both defaulting sensibly when omitted', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const bare = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130 });
  assert.deepEqual(bare.auxiliaryCapabilities, []);
  const withAux = store.createVoltageMonitor({
    device: { id: 'dev-2', name: 'Sonoff Energy Meter' }, minVoltage: 110, maxVoltage: 130,
    auxiliaryCapabilities: ['measure_power', 'meter_power'],
    messageTemplateUndervoltage: '%monitor% baixa: %voltage% V (%power% W)'
  });
  assert.deepEqual(withAux.auxiliaryCapabilities, ['measure_power', 'meter_power']);
  assert.equal(withAux.messageTemplateUndervoltage, '%monitor% baixa: %voltage% V (%power% W)');
  // Overvoltage/normalized weren't overridden — still fall back to the English constant.
  assert.equal(withAux.messageTemplateOvervoltage, '%monitor% is in overvoltage - %voltage% V.');
});

test('upsertVoltageMonitor passes auxiliaryCapabilities through on creation and can update it on an existing monitor', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const { monitor, created } = store.upsertVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130, auxiliaryCapabilities: ['measure_power'] });
  assert.equal(created, true);
  assert.deepEqual(monitor.auxiliaryCapabilities, ['measure_power']);
  const second = store.upsertVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130, auxiliaryCapabilities: ['measure_power', 'meter_power'] });
  assert.equal(second.created, false);
  assert.deepEqual(second.monitor.auxiliaryCapabilities, ['measure_power', 'meter_power']);
});

test('updateVoltageMonitorIdentity resets auxiliaryCapabilities alongside the new device', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130, auxiliaryCapabilities: ['measure_power'] });
  store.updateVoltageMonitorIdentity(monitor, { device: { id: 'dev-2', name: 'New Meter' }, auxiliaryCapabilities: ['measure_power', 'measure_current'] });
  assert.equal(monitor.deviceId, 'dev-2');
  assert.deepEqual(monitor.auxiliaryCapabilities, ['measure_power', 'measure_current']);
  // A device change with no auxiliaryCapabilities passed (new device has none) clears it, not leaves the old device's list stale.
  store.updateVoltageMonitorIdentity(monitor, { device: { id: 'dev-3', name: 'No Power Meter' } });
  assert.deepEqual(monitor.auxiliaryCapabilities, []);
});

test('deletes a voltage monitor', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130 });
  store.deleteVoltageMonitor(monitor.id);
  assert.equal(store.data.voltageMonitors[monitor.id], undefined);
});

test('consolidateHistory folds periods older than 7 days into a daily summary and drops the raw periods', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Freezer' }, threshold: 50 });
  const now = Date.parse('2026-08-29T12:00:00Z');
  const tenDaysAgo = now - 10 * 24 * 60 * 60 * 1000;
  monitor.periods = [
    { startedAt: tenDaysAgo, endedAt: tenDaysAgo + 60000, state: 'ACTIVE', seconds: 60, energy: 0.05, power: 200, current: 1 },
    { startedAt: tenDaysAgo + 60000, endedAt: tenDaysAgo + 120000, state: 'STANDBY', seconds: 60, energy: 0.01, power: 10, current: 0.1 },
    { startedAt: now - 60000, endedAt: now, state: 'ACTIVE', seconds: 60, energy: 0.02, power: 200, current: 1 } // within the last 7 days, stays raw
  ];
  store.consolidateHistory('UTC', now);
  assert.equal(monitor.periods.length, 1); // only the recent one remains granular
  assert.equal(monitor.dailySummaries.length, 1);
  const day = monitor.dailySummaries[0];
  assert.equal(day.activeSeconds, 60);
  assert.equal(day.standbySeconds, 60);
  assert.ok(Math.abs(day.activeEnergy - 0.05) < 1e-9);
  assert.ok(Math.abs(day.standbyEnergy - 0.01) < 1e-9);
});

test('consolidateHistory folds a meterReset flag into the daily summary', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Freezer' }, threshold: 50 });
  const now = Date.parse('2026-08-29T12:00:00Z');
  const tenDaysAgo = now - 10 * 24 * 60 * 60 * 1000;
  monitor.periods = [
    { startedAt: tenDaysAgo, endedAt: tenDaysAgo + 60000, state: 'ACTIVE', seconds: 60, energy: 0, power: 200, current: 1, meterReset: true },
    { startedAt: tenDaysAgo + 60000, endedAt: tenDaysAgo + 120000, state: 'ACTIVE', seconds: 60, energy: 0.02, power: 200, current: 1, meterReset: false }
  ];
  store.consolidateHistory('UTC', now);
  assert.equal(monitor.dailySummaries[0].meterResetCount, 1);
});

test('consolidateHistory merges into an existing daily summary instead of duplicating it', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Freezer' }, threshold: 50 });
  const now = Date.parse('2026-08-29T12:00:00Z');
  const tenDaysAgo = now - 10 * 24 * 60 * 60 * 1000;
  monitor.periods = [{ startedAt: tenDaysAgo, endedAt: tenDaysAgo + 60000, state: 'ACTIVE', seconds: 60, energy: 0.05, power: 200, current: 1 }];
  store.consolidateHistory('UTC', now);
  monitor.periods = [{ startedAt: tenDaysAgo + 120000, endedAt: tenDaysAgo + 180000, state: 'ACTIVE', seconds: 60, energy: 0.05, power: 200, current: 1 }];
  store.consolidateHistory('UTC', now);
  assert.equal(monitor.dailySummaries.length, 1);
  assert.equal(monitor.dailySummaries[0].activeSeconds, 120);
});

test('consolidateHistory splits a period that crosses local midnight instead of crediting it all to the start day', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Freezer' }, threshold: 50 });
  const now = Date.parse('2026-08-29T12:00:00Z');
  // 22:00 -> 02:00 São Paulo local time (UTC-3), well over 7 days before `now`: starts on day N, ends on day N+1.
  const start = Date.parse('2026-08-19T01:00:00Z'); // 2026-08-18 22:00 local
  const end = Date.parse('2026-08-19T05:00:00Z'); // 2026-08-19 02:00 local, 4h later
  monitor.periods = [{ startedAt: start, endedAt: end, state: 'ACTIVE', seconds: 4 * 60 * 60, energy: 0.4, power: 200, current: 1 }];
  store.consolidateHistory('America/Sao_Paulo', now);
  assert.equal(monitor.dailySummaries.length, 2);
  const day18 = monitor.dailySummaries.find((d) => d.date === '2026-08-18');
  const day19 = monitor.dailySummaries.find((d) => d.date === '2026-08-19');
  assert.equal(day18.activeSeconds, 2 * 60 * 60); // 22:00-00:00
  assert.equal(day19.activeSeconds, 2 * 60 * 60); // 00:00-02:00
  assert.ok(Math.abs(day18.activeEnergy - 0.2) < 1e-9); // half the energy, proportional to time
  assert.ok(Math.abs(day19.activeEnergy - 0.2) < 1e-9);
});

test('consolidateHistory drops daily summaries past the 90-day total retention', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Freezer' }, threshold: 50 });
  const now = Date.parse('2026-08-29T12:00:00Z');
  monitor.dailySummaries = [{ date: '2026-01-01', activeSeconds: 10, standbySeconds: 10, activeEnergy: 0, standbyEnergy: 0 }];
  store.consolidateHistory('UTC', now);
  assert.equal(monitor.dailySummaries.length, 0);
});

test('consolidateHistory folds old voltage periods into a min/max-only daily summary and drops the raw periods', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130 });
  const now = Date.parse('2026-08-29T12:00:00Z');
  const tenDaysAgo = now - 10 * 24 * 60 * 60 * 1000;
  monitor.periods = [
    { startedAt: tenDaysAgo, endedAt: tenDaysAgo + 60000, voltage: 118 },
    { startedAt: tenDaysAgo + 60000, endedAt: tenDaysAgo + 120000, voltage: 121 },
    { startedAt: now - 60000, endedAt: now, voltage: 119 } // within the last 7 days, stays raw
  ];
  store.consolidateHistory('UTC', now);
  assert.equal(monitor.periods.length, 1);
  assert.equal(monitor.dailySummaries.length, 1);
  assert.equal(monitor.dailySummaries[0].minVoltage, 118);
  assert.equal(monitor.dailySummaries[0].maxVoltage, 121);
});

test('consolidateHistory merges a new voltage daily summary into an existing one by widening the min/max', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 110, maxVoltage: 130 });
  const now = Date.parse('2026-08-29T12:00:00Z');
  const tenDaysAgo = now - 10 * 24 * 60 * 60 * 1000;
  monitor.periods = [{ startedAt: tenDaysAgo, endedAt: tenDaysAgo + 60000, voltage: 120 }];
  store.consolidateHistory('UTC', now);
  monitor.periods = [{ startedAt: tenDaysAgo + 120000, endedAt: tenDaysAgo + 180000, voltage: 105 }];
  store.consolidateHistory('UTC', now);
  assert.equal(monitor.dailySummaries.length, 1);
  assert.equal(monitor.dailySummaries[0].minVoltage, 105);
  assert.equal(monitor.dailySummaries[0].maxVoltage, 120);
});

test('upsertAvailabilityWatchdog creates one keyed by deviceId, defaulting the threshold to 12h', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const watchdog = store.upsertAvailabilityWatchdog({ deviceId: 'dev-1', name: 'Front door' });
  assert.equal(watchdog.deviceId, 'dev-1');
  assert.equal(watchdog.name, 'Front door');
  assert.equal(watchdog.thresholdHours, 12);
  assert.equal(watchdog.wentUnavailableAt, null);
  assert.equal(store.data.availabilityWatchdogs['dev-1'], watchdog);
});

test('upsertAvailabilityWatchdog re-running for the same device updates the threshold instead of creating a duplicate', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const first = store.upsertAvailabilityWatchdog({ deviceId: 'dev-1', name: 'Front door', thresholdHours: 6 });
  const second = store.upsertAvailabilityWatchdog({ deviceId: 'dev-1', name: 'Front door', thresholdHours: 24 });
  assert.equal(first, second);
  assert.equal(second.thresholdHours, 24);
  assert.equal(Object.keys(store.data.availabilityWatchdogs).length, 1);
});

test('upsertAvailabilityWatchdog rejects a missing deviceId', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  assert.throws(() => store.upsertAvailabilityWatchdog({ name: 'No device' }), /Pick a device/);
});

test('deleteAvailabilityWatchdog removes it by deviceId', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  store.upsertAvailabilityWatchdog({ deviceId: 'dev-1', name: 'Front door' });
  store.deleteAvailabilityWatchdog('dev-1');
  assert.equal(store.data.availabilityWatchdogs['dev-1'], undefined);
});

test('migrateAvailabilityWatchdog backfills threshold and live-state fields', () => {
  const { migrateAvailabilityWatchdog } = require('../lib/store');
  const watchdog = { deviceId: 'dev-1', name: 'Front door' };
  migrateAvailabilityWatchdog(watchdog);
  assert.equal(watchdog.thresholdHours, 12);
  assert.equal(watchdog.wentUnavailableAt, null);
  assert.equal(watchdog.reason, null);
});

test('creates a state monitor with mode "state", default true/false labels, no threshold', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createStateMonitor({ device: { id: 'dev-1', name: 'Garage door' }, capability: 'alarm_contact' });
  assert.equal(monitor.mode, 'state');
  assert.equal(monitor.trueLabel, 'True');
  assert.equal(monitor.falseLabel, 'False');
  assert.equal(monitor.capability, 'alarm_contact');
  assert.equal(monitor.threshold, undefined);
});
test('creates a state monitor with custom true/false labels', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createStateMonitor({ device: { id: 'dev-1', name: 'Garage door' }, capability: 'alarm_contact', trueLabel: 'Open', falseLabel: 'Closed' });
  assert.equal(monitor.trueLabel, 'Open');
  assert.equal(monitor.falseLabel, 'Closed');
});

test('rejects a state monitor with no capability selected', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  assert.throws(() => store.createStateMonitor({ device: { id: 'dev-1', name: 'Garage door' }, capability: '' }));
});

test('upsertStateMonitor updates labels in place instead of throwing on a duplicate device+capability', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const { monitor: first, created: firstCreated } = store.upsertStateMonitor({ device: { id: 'dev-1', name: 'Garage door' }, capability: 'alarm_contact', trueLabel: 'Open' });
  const { monitor: second, created: secondCreated } = store.upsertStateMonitor({ device: { id: 'dev-1', name: 'Garage door' }, capability: 'alarm_contact', trueLabel: 'Detected' });
  assert.equal(firstCreated, true);
  assert.equal(secondCreated, false);
  assert.equal(first, second);
  assert.equal(second.trueLabel, 'Detected');
});

test('resetStateMonitor wipes cycles/periods/totals/live state but keeps device, capability and labels', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createStateMonitor({ device: { id: 'dev-1', name: 'Garage door' }, capability: 'alarm_contact', trueLabel: 'Open', falseLabel: 'Closed' });
  monitor.cycles = [{ startedAt: 0, endedAt: 1000, duration: 1 }];
  monitor.periods = [{ startedAt: 0, endedAt: 1000, state: 'ACTIVE', seconds: 1 }];
  monitor.totals = { cycleCount: 3, activeSeconds: 900, standbySeconds: 100 };
  monitor.state = 'ACTIVE'; monitor.activeSince = 500; monitor.lastSample = { power: 1, timestamp: 500 };
  store.resetStateMonitor(monitor);
  assert.deepEqual(monitor.cycles, []);
  assert.equal(monitor.totals.cycleCount, 0);
  assert.equal(monitor.state, 'STANDBY');
  assert.equal(monitor.lastSample, null);
  assert.equal(monitor.deviceId, 'dev-1');
  assert.equal(monitor.capability, 'alarm_contact');
  assert.equal(monitor.trueLabel, 'Open');
  assert.equal(monitor.falseLabel, 'Closed');
  assert.equal(monitor.totals.activeEnergy, 0);
  assert.equal(monitor.totals.standbyEnergy, 0);
});

test('createStateMonitor with activeValues stores them; without, defaults to null (plain boolean behavior)', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const enumMonitor = store.createStateMonitor({ device: { id: 'dev-1', name: 'Washer' }, capability: 'DEVICE-state', activeValues: ['Running', 'Rinse'] });
  assert.deepEqual(enumMonitor.activeValues, ['Running', 'Rinse']);
  const boolMonitor = store.createStateMonitor({ device: { id: 'dev-2', name: 'Garage door' }, capability: 'alarm_contact' });
  assert.equal(boolMonitor.activeValues, null);
});

test('createStateMonitor stores auxiliaryCapabilities as given, defaulting to an empty array', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const withPower = store.createStateMonitor({ device: { id: 'dev-1', name: 'Washer' }, capability: 'DEVICE-state', activeValues: ['Running'], auxiliaryCapabilities: ['measure_power', 'meter_power'] });
  assert.deepEqual(withPower.auxiliaryCapabilities, ['measure_power', 'meter_power']);
  const plain = store.createStateMonitor({ device: { id: 'dev-2', name: 'Garage door' }, capability: 'alarm_contact' });
  assert.deepEqual(plain.auxiliaryCapabilities, []);
});

test('upsertStateMonitor updates activeValues in place without resetting live state, and leaves it untouched when omitted', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const { monitor: created } = store.upsertStateMonitor({ device: { id: 'dev-1', name: 'Washer' }, capability: 'DEVICE-state', activeValues: ['Running'] });
  created.state = 'ACTIVE'; created.cycles = [{ startedAt: 0, endedAt: 1000, duration: 1 }];
  const { monitor: updated, created: wasCreatedAgain } = store.upsertStateMonitor({ device: { id: 'dev-1', name: 'Washer' }, capability: 'DEVICE-state', activeValues: ['Running', 'Rinse'] });
  assert.equal(wasCreatedAgain, false);
  assert.deepEqual(updated.activeValues, ['Running', 'Rinse']);
  assert.equal(updated.state, 'ACTIVE'); // live state untouched by the upsert
  assert.equal(updated.cycles.length, 1);
  const { monitor: unchanged } = store.upsertStateMonitor({ device: { id: 'dev-1', name: 'Washer' }, capability: 'DEVICE-state' });
  assert.deepEqual(unchanged.activeValues, ['Running', 'Rinse']); // omitted on this call — left as-is
});

test('consolidateHistory folds a state monitor\'s periods into a daily summary, same as an activity monitor', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const monitor = store.createStateMonitor({ device: { id: 'dev-1', name: 'Garage door' }, capability: 'alarm_contact' });
  const now = Date.parse('2026-08-29T12:00:00Z');
  const tenDaysAgo = now - 10 * 24 * 60 * 60 * 1000;
  monitor.periods = [{ startedAt: tenDaysAgo, endedAt: tenDaysAgo + 60000, state: 'ACTIVE', seconds: 60 }];
  store.consolidateHistory('UTC', now);
  assert.equal(monitor.periods.length, 0);
  assert.equal(monitor.dailySummaries.length, 1);
  assert.equal(monitor.dailySummaries[0].activeSeconds, 60);
});

// load() migrations — extracted to standalone functions specifically so each can be tested
// directly against a bare, incomplete object (mimicking data saved by an older build) without
// needing to load a whole store first.
test('migrateActivityMonitor backfills every field an older build might not have saved', () => {
  const monitor = { capability: undefined };
  SentinelStore.migrateActivityMonitor(monitor);
  assert.equal(monitor.capability, 'measure_power');
  assert.deepEqual(monitor.auxiliaryCapabilities, []);
  assert.deepEqual(monitor.cycles, []);
  assert.deepEqual(monitor.periods, []);
  assert.deepEqual(monitor.totals, { cycleCount: 0, activeSeconds: 0, standbySeconds: 0, activeEnergy: 0, standbyEnergy: 0 });
  assert.equal(monitor.threshold, 40);
  assert.equal(monitor.calibrating, true); // no threshold saved — falls back and flags as still calibrating
});

test('migrateActivityMonitor leaves an already-calibrated threshold untouched', () => {
  const monitor = { threshold: 75, calibrating: false };
  SentinelStore.migrateActivityMonitor(monitor);
  assert.equal(monitor.threshold, 75);
  assert.equal(monitor.calibrating, false);
});

test('migrateStateMonitor backfills fields and drops the superseded activeValue', () => {
  const monitor = { activeValue: true };
  SentinelStore.migrateStateMonitor(monitor);
  assert.equal(monitor.mode, 'state');
  assert.equal('activeValue' in monitor, false);
  assert.equal(monitor.trueLabel, 'True');
  assert.equal(monitor.falseLabel, 'False');
  assert.equal(monitor.activeValues, null);
  assert.deepEqual(monitor.auxiliaryCapabilities, []);
  assert.equal(monitor.totals.activeEnergy, 0);
});

test('migrateGroup backfills the conjunction and message templates', () => {
  const group = {};
  SentinelStore.migrateGroup(group);
  assert.equal(group.conjunction, 'and');
  assert.equal(group.messageTemplateZero, '');
  assert.equal(group.mismatchSince, null);
});

test('migrateGroup turns a garage door group into a doors group and keeps everything else', () => {
  const group = { id: 'g', name: 'Garages', type: 'garage', expectedState: false, mismatchSince: 5, messageTemplateOne: 'mine', dailySummaries: [{ date: '2026-12-01', mismatchSeconds: 60, checkCount: 2 }], devices: [{ id: 'd1', name: 'A' }, { id: 'd2', name: 'B' }] };
  SentinelStore.migrateGroup(group);
  assert.equal(group.type, 'contact');
  assert.deepEqual(group.devices, [{ id: 'd1', name: 'A', capability: 'garagedoor_closed' }, { id: 'd2', name: 'B', capability: 'garagedoor_closed' }]);
  assert.deepEqual([group.mismatchSince, group.messageTemplateOne, group.dailySummaries.length], [5, 'mine', 1]);
});

test('migrateGroup leaves an already-set mismatchSince untouched', () => {
  const group = { mismatchSince: 12345 };
  SentinelStore.migrateGroup(group);
  assert.equal(group.mismatchSince, 12345);
});

test('createGroup starts with mismatchSince null', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const group = store.createGroup({ name: 'Doors', type: 'contact', expectedState: false, devices: [{ id: 'd1', name: 'A' }, { id: 'd2', name: 'B' }] });
  assert.equal(group.mismatchSince, null);
});

test('migrateVoltageMonitor defaults stabilizationMinutes to 5 for monitors saved before the grace window existed', () => {
  const monitor = {};
  SentinelStore.migrateVoltageMonitor(monitor);
  assert.equal(monitor.capability, 'measure_voltage');
  assert.equal(monitor.stabilizationMinutes, 5);
  assert.equal(monitor.pendingNormalSince, null);
});

test('compactVoltagePeriods merges adjacent same-state periods into one bucket without losing min/max/sum/count', () => {
  const { compactVoltagePeriods } = require('../lib/store');
  const { VOLTAGE_BUCKET_MS } = require('../lib/voltage-engine');
  const mk = (i, state, v) => ({ startedAt: i * 60000, endedAt: i * 60000 + 60000, seconds: 60, state, minVoltage: v, maxVoltage: v + 1, voltageSum: (v + 0.5) * 12, sampleCount: 12 });
  const perBucket = VOLTAGE_BUCKET_MS / 60000;
  const periods = [];
  for (let i = 0; i < perBucket; i += 1) periods.push(mk(i, 'NORMAL', 220 + i)); // first bucket, all NORMAL
  periods.push(mk(perBucket, 'UNDERVOLTAGE', 180)); // state change starts a new bucket
  periods.push(mk(perBucket + 1, 'UNDERVOLTAGE', 175));
  const result = compactVoltagePeriods(periods);
  assert.equal(result.length, 2);
  assert.equal(result[0].state, 'NORMAL');
  assert.equal(result[0].sampleCount, 12 * perBucket);
  assert.equal(result[0].seconds, 60 * perBucket);
  assert.equal(result[0].minVoltage, 220);
  assert.equal(result[0].maxVoltage, 220 + perBucket - 1 + 1);
  assert.equal(result[0].endedAt, perBucket * 60000);
  assert.equal(result[1].state, 'UNDERVOLTAGE');
  assert.equal(result[1].minVoltage, 175);
  assert.equal(result[1].sampleCount, 24);
  assert.equal('bucketed' in result[0], false);
  // legacy single-`voltage` periods are never merged
  const legacy = compactVoltagePeriods([{ startedAt: 0, endedAt: 1000, state: 'NORMAL', voltage: 220 }, { startedAt: 1000, endedAt: 2000, state: 'NORMAL', voltage: 221 }]);
  assert.equal(legacy.length, 2);
});

test('consolidateHistory compacts a voltage monitor stored with 1-minute periods', async () => {
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const now = Date.now();
  const monitor = store.createVoltageMonitor({ device: { id: 'dev-1', name: 'Shelly 3EM' }, minVoltage: 200, maxVoltage: 240 });
  monitor.periods = Array.from({ length: 60 }, (_, i) => ({ startedAt: now - (60 - i) * 60000, endedAt: now - (59 - i) * 60000, seconds: 60, state: 'NORMAL', minVoltage: 219, maxVoltage: 221, voltageSum: 220 * 12, sampleCount: 12 }));
  store.consolidateHistory('America/Sao_Paulo', now);
  assert.equal(monitor.periods.length, 12);
  assert.equal(monitor.periods.reduce((sum, p) => sum + p.sampleCount, 0), 720);
});

test('consolidateHistory drops cycles older than the cycle retention window but keeps recent ones and the lifetime counter', async () => {
  const { CYCLE_RETENTION_DAYS } = require('../lib/store');
  const store = new SentinelStore(fakeSettings());
  await store.load();
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  const monitor = store.createMonitor({ device: { id: 'dev-1', name: 'Pump' }, threshold: 50 });
  monitor.cycles = [
    { startedAt: now - (CYCLE_RETENTION_DAYS + 10) * DAY, endedAt: now - (CYCLE_RETENTION_DAYS + 10) * DAY + 1000, duration: 1 },
    { startedAt: now - 5 * DAY, endedAt: now - 5 * DAY + 1000, duration: 1 }
  ];
  monitor.totals.cycleCount = 2;
  store.consolidateHistory('America/Sao_Paulo', now);
  assert.equal(monitor.cycles.length, 1);
  assert.equal(monitor.totals.cycleCount, 2);
});

test('message settings: default off, kept when set, and old data without them loads', async () => {
  const data = {};
  const settings = { get: (k) => data[k], set: async (k, v) => { data[k] = v; }, unset: () => {} };
  const store = new SentinelStore(settings);
  await store.load();
  assert.deepEqual(store.getMessageSettings(), { messageLanguage: '', decimalComma: false });
  store.updateMessageSettings({ decimalComma: true });
  assert.equal(store.getMessageSettings().decimalComma, true);
  store.updateMessageSettings({ decimalComma: 'nonsense' });
  assert.equal(store.getMessageSettings().decimalComma, false); // only a real true (or the string "true") counts
  store.updateMessageSettings({ decimalComma: 'true' });
  await store.save();
  const reloaded = new SentinelStore(settings);
  await reloaded.load();
  assert.equal(reloaded.getMessageSettings().decimalComma, true);
});

test('message settings: the default message language is kept when it is one the wording covers, and blank (follow Homey) otherwise', async () => {
  const data = {};
  const settings = { get: (k) => data[k], set: async (k, v) => { data[k] = v; }, unset: () => {} };
  const store = new SentinelStore(settings);
  await store.load();
  assert.equal(store.getMessageSettings().messageLanguage, '');
  store.updateMessageSettings({ messageLanguage: 'pt' }); // Portuguese is not a Homey language but is covered by the wording files
  assert.equal(store.getMessageSettings().messageLanguage, 'pt');
  store.updateMessageSettings({ decimalComma: true }); // an unrelated change keeps it
  assert.equal(store.getMessageSettings().messageLanguage, 'pt');
  store.updateMessageSettings({ messageLanguage: 'xx' });
  assert.equal(store.getMessageSettings().messageLanguage, '');
  store.updateMessageSettings({ messageLanguage: 'de' });
  await store.save();
  const reloaded = new SentinelStore(settings);
  await reloaded.load();
  assert.equal(reloaded.getMessageSettings().messageLanguage, 'de');
});

test('new Activity, State and manual monitors take the starting wording they are given, and the English constants otherwise', async () => {
  const store = new SentinelStore({ get: () => undefined, set: async () => {}, unset: () => {} });
  await store.load();
  const given = { messageTemplateStarted: 'ligou', messageTemplateFinished: 'desligou' };
  const a = store.createMonitor({ device: { id: 'a', name: 'A' }, ...given });
  assert.deepEqual([a.messageTemplateStarted, a.messageTemplateFinished], ['ligou', 'desligou']);
  const plain = store.createMonitor({ device: { id: 'b', name: 'B' } });
  assert.equal(plain.messageTemplateStarted, '%monitor% turned on (%power% W)');
  const m = store.upsertManualMonitor({ device: { id: 'c', name: 'C' }, ...given }).monitor;
  assert.deepEqual([m.messageTemplateStarted, m.messageTemplateFinished], ['ligou', 'desligou']);
  const s = store.upsertStateMonitor({ device: { id: 'd', name: 'D' }, capability: 'alarm_contact', ...given }).monitor;
  assert.deepEqual([s.messageTemplateStarted, s.messageTemplateFinished], ['ligou', 'desligou']);
  const s2 = store.createStateMonitor({ device: { id: 'e', name: 'E' }, capability: 'alarm_contact' });
  assert.equal(s2.messageTemplateFinished, '%monitor% is now %label% (%count% today)');
});

test('binary counters saved by an older version are dropped on load and do not come back at the next save', async () => {
  const data = {};
  const settings = { get: (k) => data[k], set: async (k, v) => { data[k] = v; }, unset: () => {} };
  const store = new SentinelStore(settings);
  await store.load();
  store.data.binaryCounters = { b1: { id: 'b1', name: 'Campainha', totalCount: 5, dailyCounts: [], lastEventAt: null, messageTemplate: '' } };
  await store.save();
  assert.ok(JSON.stringify(data).includes('Campainha')); // an older build's data really is in storage
  const reloaded = new SentinelStore(settings);
  await reloaded.load();
  assert.equal(reloaded.data.binaryCounters, undefined);
  await reloaded.save();
  assert.equal(JSON.stringify(data).includes('Campainha'), false);
});

test('ids from URLs cannot reach Object.prototype: __proto__ is an ordinary missing key in every collection', async () => {
  const store = new SentinelStore({ get: () => undefined, set: async () => {}, unset: () => {} });
  await store.load();
  for (const key of ['monitors', 'stateMonitors', 'voltageMonitors', 'groups', 'availabilityWatchdogs']) {
    assert.equal(store.data[key]['__proto__'], undefined, key);
    assert.equal(store.data[key]['constructor'], undefined, key);
  }
});

test('message settings: a price and currency saved by an earlier version are dropped, nothing else changes', async () => {
  const data = { 'sentinels:v2': { schemaVersion: 2, meta: { monitors: {}, groups: {}, voltageMonitors: {}, messageSettings: { messageLanguage: 'pt', decimalComma: true, pricePerKwh: 0.85, currency: 'R$' } }, series: {} } };
  const store = new SentinelStore({ get: (k) => data[k], set: async (k, v) => { data[k] = v; }, unset: () => {} });
  await store.load();
  assert.deepEqual(store.getMessageSettings(), { messageLanguage: 'pt', decimalComma: true });
});

test('migration: a manual monitor is never left calibrating, and older monitors get observedSince and lastCycleEndedAt', () => {
  const { migrateActivityMonitor, migrateStateMonitor } = require('../lib/store');
  const manual = { mode: 'manual', threshold: null, cycles: [{ startedAt: 5, endedAt: 9 }], periods: [{ startedAt: 3 }] };
  migrateActivityMonitor(manual);
  assert.deepEqual([manual.threshold, manual.calibrating, manual.observedSince, manual.lastCycleEndedAt], [null, false, 3, 9]);
  const door = { periods: [], cycles: [], dailySummaries: [{ date: '2026-09-01' }] };
  migrateStateMonitor(door);
  assert.equal(door.observedSince, Date.parse('2026-09-01T12:00:00Z'));
  assert.equal(door.lastCycleEndedAt, null);
});
