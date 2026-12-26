'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { GROUP_TYPES, assertGroupDevice, groupMember, checkGroup, groupStatistics, groupDailyBreakdown } = require('../lib/groups');

function fakeGateway(devicesById) {
  return { async getDevice(id) { return devicesById[id] || null; } };
}

test('GROUP_TYPES: doors, windows and garage doors are one type, garagedoor_closed inverted', () => {
  // garagedoor_closed reports true when CLOSED — inverted so "Open" as the expected state
  // means "capability should read false", not a silent polarity mixup.
  assert.deepEqual(GROUP_TYPES.contact.sources.map(({ capability, invert }) => [capability, invert]), [['alarm_contact', false], ['alarm_open', false], ['garagedoor_closed', true]]);
  assert.equal(GROUP_TYPES.garage, undefined);
});

test('groupMember stores the capability a member is read through, and an edit keeps it', () => {
  const garage = { id: 'g', name: 'Garage', capabilities: ['garagedoor_closed'] };
  assert.deepEqual(groupMember('contact', garage), { id: 'g', name: 'Garage', capability: 'garagedoor_closed' });
  const both = { id: 'b', name: 'Both', capabilities: ['garagedoor_closed', 'alarm_contact'] };
  assert.equal(groupMember('contact', both).capability, 'alarm_contact'); // the sensor, not the opener
  assert.equal(groupMember('contact', both, { id: 'b', capability: 'garagedoor_closed' }).capability, 'garagedoor_closed');
  assert.equal(groupMember('contact', { id: 'g', name: 'G', capability: 'garagedoor_closed' }).capability, 'garagedoor_closed'); // a stored member, as when another one is pruned
  assert.deepEqual(groupMember('light', { id: 'l', name: 'L', capabilities: ['onoff'] }), { id: 'l', name: 'L' });
});

test('checkGroup judges a door, an open alarm and a garage door together, each by its own capability', async () => {
  const group = {
    type: 'contact', expectedState: false, conjunction: 'and', messageTemplateZero: 'All closed', messageTemplateOne: '%items% open', messageTemplateMany: '%count% open: %items%',
    devices: [{ id: 'd', name: 'Door' }, { id: 'l', name: 'Lid', capability: 'alarm_open' }, { id: 'g', name: 'Garage', capability: 'garagedoor_closed' }]
  };
  const home = (door, lid, garageClosed) => fakeGateway({
    d: { name: 'Door', capabilitiesObj: { alarm_contact: { value: door } } },
    l: { name: 'Lid', capabilitiesObj: { alarm_open: { value: lid } } },
    g: { name: 'Garage', capabilitiesObj: { garagedoor_closed: { value: garageClosed } } }
  });
  assert.equal((await checkGroup(group, home(false, false, true))).message, 'All closed');
  assert.equal((await checkGroup(group, home(false, false, false))).message, 'Garage open');
  assert.equal((await checkGroup(group, home(true, true, true))).message, '2 open: Door and Lid');
});

test('assertGroupDevice throws for a device missing the group type\'s capability', () => {
  const group = { type: 'contact' };
  assert.throws(() => assertGroupDevice(group, { capabilities: ['onoff'] }), /isn't compatible/);
  assert.doesNotThrow(() => assertGroupDevice(group, { capabilities: ['alarm_contact'] }));
});

test('checkGroup reports zero mismatches when every device matches the expected state', () => {
  const group = {
    type: 'contact', expectedState: false, conjunction: 'and',
    messageTemplateZero: 'All closed', messageTemplateOne: '%items% open', messageTemplateMany: '%count% open: %items%',
    devices: [{ id: 'd1', name: 'Front door' }, { id: 'd2', name: 'Back door' }]
  };
  const gateway = fakeGateway({
    d1: { name: 'Front door', capabilitiesObj: { alarm_contact: { value: false } } },
    d2: { name: 'Back door', capabilitiesObj: { alarm_contact: { value: false } } }
  });
  return checkGroup(group, gateway).then((result) => {
    assert.equal(result.mismatchCount, 0);
    assert.equal(result.matchCount, 2);
    assert.equal(result.message, 'All closed');
  });
});

test('checkGroup lists mismatching devices by name and renders the "one" vs "many" template', async () => {
  const group = {
    type: 'contact', expectedState: false, conjunction: 'and',
    messageTemplateZero: 'All closed', messageTemplateOne: '%items% is open', messageTemplateMany: '%count% open: %items%',
    devices: [{ id: 'd1', name: 'Front door' }, { id: 'd2', name: 'Back door' }]
  };
  const gateway = fakeGateway({
    d1: { name: 'Front door', capabilitiesObj: { alarm_contact: { value: true } } },
    d2: { name: 'Back door', capabilitiesObj: { alarm_contact: { value: false } } }
  });
  const result = await checkGroup(group, gateway);
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.mismatchList, 'Front door');
  assert.match(result.message, /Front door is open/);
});

test('checkGroup applies the inverted polarity of garage doors correctly', async () => {
  const group = {
    type: 'contact', expectedState: true /* "Open" */, conjunction: 'and',
    messageTemplateZero: 'All open', messageTemplateOne: '%items% closed', messageTemplateMany: '%items%',
    devices: [{ id: 'd1', name: 'Main garage', capability: 'garagedoor_closed' }, { id: 'd2', name: 'Side garage', capability: 'garagedoor_closed' }]
  };
  // garagedoor_closed === true means CLOSED — expecting "Open" (target=false after invert)
  // means a device reporting closed:true is a mismatch.
  const gateway = fakeGateway({
    d1: { name: 'Main garage', capabilitiesObj: { garagedoor_closed: { value: true } } },
    d2: { name: 'Side garage', capabilitiesObj: { garagedoor_closed: { value: false } } }
  });
  const result = await checkGroup(group, gateway);
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.mismatchList, 'Main garage');
});

test('checkGroup honors an explicit expectedOverride instead of the group\'s own default', async () => {
  const group = {
    type: 'contact', expectedState: false, conjunction: 'and',
    messageTemplateZero: 'zero', messageTemplateOne: 'one', messageTemplateMany: 'many',
    devices: [{ id: 'd1', name: 'A' }, { id: 'd2', name: 'B' }]
  };
  const gateway = fakeGateway({
    d1: { name: 'A', capabilitiesObj: { alarm_contact: { value: true } } },
    d2: { name: 'B', capabilitiesObj: { alarm_contact: { value: true } } }
  });
  // Default expects false (closed) — both are open, so overriding the expectation to true
  // (open) should flip it back to zero mismatches.
  const result = await checkGroup(group, gateway, true);
  assert.equal(result.mismatchCount, 0);
});

test('checkGroup throws for a group with fewer than two devices', async () => {
  const group = { type: 'contact', expectedState: false, devices: [{ id: 'd1', name: 'A' }] };
  await assert.rejects(() => checkGroup(group, fakeGateway({})), /at least two devices/);
});

test('checkGroup treats an unreachable device (gateway returns null) as a mismatch', async () => {
  const group = {
    type: 'contact', expectedState: false, conjunction: 'and',
    messageTemplateZero: 'zero', messageTemplateOne: '%items%', messageTemplateMany: '%items%',
    devices: [{ id: 'd1', name: 'Ghost door' }, { id: 'd2', name: 'Real door' }]
  };
  const gateway = fakeGateway({ d2: { name: 'Real door', capabilitiesObj: { alarm_contact: { value: false } } } });
  const result = await checkGroup(group, gateway);
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.mismatchList, 'Ghost door');
});

test('groupStatistics sums mismatchSeconds/checkCount across dailySummaries within the period', () => {
  const group = {
    dailySummaries: [
      { date: '2025-12-01', mismatchSeconds: 9999, checkCount: 999 }, // well outside any window below
      { date: '2026-01-14', mismatchSeconds: 600, checkCount: 10 },
      { date: '2026-01-15', mismatchSeconds: 0, checkCount: 8 }
    ]
  };
  const now = Date.parse('2026-01-15T12:00:00Z');
  const dayStats = groupStatistics(group, 'day', 'UTC', now);
  assert.equal(dayStats.mismatch_seconds, 0);
  assert.equal(dayStats.check_count, 8);

  const weekStats = groupStatistics(group, 'week', 'UTC', now);
  assert.equal(weekStats.mismatch_seconds, 600); // 12-01 falls outside the last 7 days, the other two don't
  assert.equal(weekStats.check_count, 18);
});

test('groupDailyBreakdown pads missing days with zero and reads mismatchSeconds for days that have data', () => {
  const group = {
    dailySummaries: [
      { date: '2026-01-13', mismatchSeconds: 300, checkCount: 5 },
      { date: '2026-01-15', mismatchSeconds: 120, checkCount: 8 }
    ]
  };
  const now = Date.parse('2026-01-15T12:00:00Z');
  const breakdown = groupDailyBreakdown(group, 3, 'UTC', now);
  assert.deepEqual(breakdown, [
    { date: '2026-01-13', mismatchSeconds: 300 },
    { date: '2026-01-14', mismatchSeconds: 0 },
    { date: '2026-01-15', mismatchSeconds: 120 }
  ]);
});

test('groupDailyBreakdown and groupStatistics keep one bucket per calendar day across a DST change', () => {
  const { groupDailyBreakdown, groupStatistics } = require('../lib/groups');
  const tz = 'America/New_York';
  const now = Date.parse('2026-03-10T15:00:00Z');
  const group = { dailySummaries: [{ date: '2026-03-08', mismatchSeconds: 60, checkCount: 1 }] };
  assert.deepEqual(groupDailyBreakdown(group, 4, tz, now).map((d) => d.date), ['2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10']);
  assert.equal(groupStatistics(group, 'week', tz, now).mismatch_seconds, 60);
});

test('evaluateGroup: a device that is gone counts as a mismatch under its own stored name (not a neighbour\'s)', () => {
  const { evaluateGroup } = require('../lib/groups');
  const group = { name: 'Fontes', type: 'switch', expectedState: true, conjunction: 'and', devices: [{ id: 'a', name: 'Alfa' }, { id: 'b', name: 'Beta' }, { id: 'c', name: 'Gama' }], messageTemplateZero: '', messageTemplateOne: '', messageTemplateMany: '' };
  const on = (name) => ({ name, capabilitiesObj: { onoff: { value: true } } });
  // Beta is off, Gama no longer exists: the names must come out as Beta and Gama, not shifted.
  const result = evaluateGroup(group, [on('Alfa'), { name: 'Beta', capabilitiesObj: { onoff: { value: false } } }, null]);
  assert.equal(result.mismatchList, 'Beta\nGama');
  assert.equal(result.matchCount, 1);
});

test('readGroupMembers: a deleted device comes back as null; any other failure still throws', async () => {
  const { readGroupMembers, readGroupDevices } = require('../lib/groups');
  const group = { devices: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] };
  const gateway = { getDevice: async (id) => { if (id === 'b') throw Object.assign(new Error('Not Found: Device with ID b'), { statusCode: 404 }); return { id }; } };
  assert.deepEqual(await readGroupMembers(group, gateway), [{ id: 'a' }, null]);
  const flaky = { getDevice: async () => { throw new Error('socket hang up'); } };
  await assert.rejects(readGroupMembers(group, flaky), /socket hang up/);
  await assert.rejects(readGroupDevices({ devices: [{ id: 'a', name: 'A' }] }, gateway), /at least two/);
});

test('evaluateGroup: ignoreMissing leaves a deleted member out of the count (the on-demand check still shows it)', () => {
  const { evaluateGroup } = require('../lib/groups');
  const group = { name: 'G', type: 'switch', expectedState: true, devices: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], messageTemplateZero: '', messageTemplateOne: '', messageTemplateMany: '' };
  const on = (name) => ({ name, capabilitiesObj: { onoff: { value: true } } });
  const devices = [on('A'), on('B'), null];
  const strict = evaluateGroup(group, devices);
  assert.deepEqual([strict.mismatchCount, strict.checkedCount, strict.mismatchList], [1, 3, 'C']);
  const lenient = evaluateGroup(group, devices, undefined, { ignoreMissing: true });
  assert.deepEqual([lenient.mismatchCount, lenient.checkedCount, lenient.matchCount], [0, 2, 2]);
});
