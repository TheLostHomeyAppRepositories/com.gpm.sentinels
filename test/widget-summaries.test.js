'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeApp } = require('./helpers/fake-app');
const { watchdogsWidgetSummary, voltageWidgetSummary, solarWidgetSummary } = require('../lib/widget-summaries');

test('watchdogs: the ones that are down come first, with how long and why, then the rest by name', () => {
  const now = 1_000_000;
  const summary = watchdogsWidgetSummary([
    { deviceId: 'b', name: 'Zeta', thresholdHours: 12, wentUnavailableAt: null, available: true, lastSeenAt: 'x' },
    { deviceId: 'a', name: 'Alfa', thresholdHours: 12, wentUnavailableAt: null },
    { deviceId: 'c', name: 'Bomba', thresholdHours: 6, wentUnavailableAt: now - 90_000, reason: 'stale', ignoreUnavailable: true, available: false }
  ], now);
  assert.equal(summary.total, 3);
  assert.equal(summary.downCount, 1);
  assert.deepEqual([summary.staleCount, summary.unavailableCount, summary.okCount], [1, 0, 2]);
  assert.deepEqual(summary.items.map((item) => item.name), ['Bomba', 'Alfa', 'Zeta']);
  assert.equal(summary.items[0].reason, 'stale');
  assert.equal(summary.items[0].downSeconds, 90);
  assert.equal(summary.items[0].silenceOnly, true);
  assert.equal(summary.items[1].available, true); // unknown availability is not shown as down
  assert.equal(summary.items[1].down, false);
});

test('watchdogs: nothing configured gives an empty summary, not an error', () => {
  assert.deepEqual(watchdogsWidgetSummary(undefined), { total: 0, downCount: 0, staleCount: 0, unavailableCount: 0, okCount: 0, lowBatteryCount: 0, scanning: false, items: [] });
});

test('voltage: keeps the reading, today\'s range and episodes, and the configured band; missing numbers stay null', () => {
  const summary = voltageWidgetSummary([
    { id: 'v2', name: 'Voltagem B', state: 'NORMAL', currentVoltage: 220.4, minVoltage: 218.1, maxVoltage: 222.6, undervoltageCount: 0, overvoltageCount: 1, configuredMinVoltage: 200, configuredMaxVoltage: 240 },
    { id: 'v1', name: 'Voltagem A', state: 'UNDERVOLTAGE', currentVoltage: 190, minVoltage: 188, maxVoltage: 221, undervoltageCount: 2, overvoltageCount: 0, configuredMinVoltage: 200, configuredMaxVoltage: 240 },
    { id: 'v3', name: 'Voltagem C', state: 'NORMAL', currentVoltage: null, minVoltage: null, maxVoltage: null }
  ]);
  assert.deepEqual(summary.items.map((item) => item.name), ['Voltagem A', 'Voltagem B', 'Voltagem C']);
  assert.equal(summary.abnormalCount, 1);
  assert.equal(summary.items[0].undervoltageCount, 2);
  assert.equal(summary.items[1].overvoltageCount, 1);
  assert.equal(summary.items[1].bandMin, 200);
  assert.equal(summary.items[2].currentVoltage, null);
  assert.equal(summary.items[2].bandMin, null);
});

test('health: unavailable is bad, silent or low battery is a warning, everything fine is good', () => {
  const { healthWidgetSummary } = require('../lib/widget-summaries');
  const fine = healthWidgetSummary({ scan: { monitored: 10, problems: [] } });
  assert.equal(fine.level, 'good');
  assert.equal(fine.rows[0].text, 'All 10 fine');

  const warn = healthWidgetSummary({ scan: { monitored: 10, problems: [{ name: 'Quiet', reason: 'stale' }, { name: 'Weak', reason: null, lowBattery: true }] } });
  assert.equal(warn.level, 'warn');
  assert.equal(warn.rows[0].text, '1 not reporting, 1 low battery');
  assert.deepEqual(warn.rows[0].names, ['Quiet', 'Weak']);

  const bad = healthWidgetSummary({ scan: { monitored: 10, problems: [{ name: 'Gone', reason: 'unavailable' }] }, watchdogs: [{ name: 'Pump', wentUnavailableAt: 1 }] });
  assert.equal(bad.level, 'bad');
  assert.equal(bad.rows[0].count, 2);
});

test('health: running monitors only inform, voltage outside its band is bad, a reported group mismatch is a warning', () => {
  const { healthWidgetSummary } = require('../lib/widget-summaries');
  const summary = healthWidgetSummary({
    activityMonitors: [{ name: 'Washer', state: 'ACTIVE' }, { name: 'Fridge', state: 'STANDBY' }],
    voltageSummaries: [{ name: 'Phase A', state: 'NORMAL' }, { name: 'Phase B', state: 'UNDERVOLTAGE' }],
    groups: [{ name: 'Doors', devices: [{}, {}], mismatchSince: 5 }, { name: 'Lights', devices: [{}, {}], mismatchSince: null }, { name: 'Broken', devices: [{}], mismatchSince: 9 }]
  });
  const row = (key) => summary.rows.find((r) => r.key === key);
  assert.deepEqual([row('running').level, row('running').text, row('running').names], ['info', '1 running', ['Washer']]);
  assert.deepEqual([row('voltage').level, row('voltage').text], ['bad', '1 out of range']);
  assert.deepEqual([row('groups').level, row('groups').count, row('groups').total], ['warn', 1, 2]); // a group with one device is not judged
  assert.equal(summary.level, 'bad');
  assert.equal(summary.attentionCount, 2); // voltage and groups; "running" never counts
});

test('health: nothing configured gives no rows, and long lists are cut to three names', () => {
  const { healthWidgetSummary } = require('../lib/widget-summaries');
  assert.deepEqual(healthWidgetSummary({}), { level: 'good', attentionCount: 0, scanning: false, rows: [] });
  const many = healthWidgetSummary({ scan: { monitored: 9, problems: ['e', 'd', 'c', 'b', 'a'].map((name) => ({ name, reason: 'stale' })) } });
  assert.deepEqual([many.rows[0].names, many.rows[0].more], [['a', 'b', 'c'], 2]);
});

test('solar: one bar per day in order, a day without data stays null, and the neighbours are the periods Homey keeps', () => {
  const day = (value) => ({ electricity: { generatedPeriod: value } });
  const report = { electricity: { generatedPeriod: 30.5 }, subReports: { '2026-12-02': day(0), '2026-12-01': day(30.5), '2026-12-03': day(null) } };
  const summary = solarWidgetSummary(report, 'month', '2026-12', ['2026-10', '2026-12']);
  assert.deepEqual(summary.bars, [{ key: '2026-12-01', value: 30.5 }, { key: '2026-12-02', value: 0 }, { key: '2026-12-03', value: null }]);
  assert.deepEqual([summary.total, summary.previous, summary.next], [30.5, '2026-10', null]);
});

test('solar: asks Homey once per period while cached, falls back to a period that exists, and forgets a failure', async () => {
  const asked = []; let fail = true;
  const app = fakeApp({ gateway: {
    getEnergyReportPeriods: async () => ({ month: ['2020-01', '2020-02'], year: ['2020'] }),
    getEnergyReport: async (scope, period) => { asked.push(`${scope} ${period}`); if (fail) throw new Error('busy'); return { electricity: { generatedPeriod: 1 }, subReports: {} }; }
  } });
  await assert.rejects(app.getSolarWidgetSummary('month', '2020-01'), /busy/);
  fail = false;
  assert.equal((await app.getSolarWidgetSummary('month', '2020-01')).next, '2020-02');
  await app.getSolarWidgetSummary('month', '2020-01');
  assert.equal((await app.getSolarWidgetSummary('month', '../devices')).period, '2020-02');
  assert.equal((await app.getSolarWidgetSummary('year')).period, '2020');
  assert.deepEqual(asked, ['month 2020-01', 'month 2020-01', 'month 2020-02', 'year 2020']);
});

test('solar: a Homey without any energy report gives an empty summary', async () => {
  const app = fakeApp({ gateway: { getEnergyReportPeriods: async () => ({ month: [], year: [] }) } });
  assert.deepEqual(await app.getSolarWidgetSummary('month'), { scope: 'month', period: null, previous: null, next: null, total: null, bars: [] });
});
