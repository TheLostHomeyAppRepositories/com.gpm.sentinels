'use strict';
// "Join pauses" of a State monitor: a rain sensor that dries for ten minutes and gets wet again is one rain. Such a sensor
// only reports changes, so the end has to come from a timer, also after a restart or a changed time.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeApp, memoryStore } = require('./helpers/fake-app');
const { ActivityEngine } = require('../lib/activity-engine');
const api = require('../api');

const MIN = 60 * 1000;
async function runtime(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 11, 12) });
  const fired = []; let handler;
  const device = { id: 'r', name: 'Rain sensor', capabilities: ['alarm_rain'], capabilitiesObj: { alarm_rain: { type: 'boolean', value: false } } };
  const card = (name) => ({ trigger: async (tokens) => { fired.push([name, Math.round(tokens.duration / 60) || 0]); } });
  const app = fakeApp({
    store: await memoryStore(), engine: new ActivityEngine(), _logEvent() {}, inAppContext: (run) => run(), _fireCycleTriggers: async () => {}, _scheduleOverrunChecks: async () => {},
    stateCards: { started: card('started'), finished: card('finished') },
    gateway: { getDevice: async () => device, unsubscribeCapabilities() {}, subscribeCapabilities: async (owner, id, capability, aux, run) => { handler = run; } }
  });
  const say = (value) => handler(value, Date.now(), device);
  const pass = async (minutes) => { t.mock.timers.tick(minutes * MIN); for (let i = 0; i < 5; i += 1) await Promise.resolve(); await new Promise((resolve) => setImmediate(resolve)); };
  return { app, homey: { app }, fired, say, pass };
}
const body = { deviceId: 'r', capability: 'alarm_rain', type: 'rain' };

test('a short pause does not end it; a long one does, once, without a further reading and without counting the wait', async (t) => {
  const { homey, fired, say, pass } = await runtime(t);
  const monitor = await api.createStateMonitor({ homey, body: { ...body, continuityMinutes: '15' } });
  assert.equal(monitor.continuityMinutes, 15);
  await say(false); await pass(1);
  await say(true); await pass(20);
  await say(false); await pass(10);
  await say(true); await pass(10);
  await say(false); await pass(14);
  assert.deepEqual(fired, [['started', 0]]);
  await pass(2);
  assert.deepEqual(fired, [['started', 0], ['finished', 40]]);
});

test('left out or blank it ends at once; a time made longer or shorter counts for the pause going on; nonsense is refused', async (t) => {
  const { homey, fired, say, pass } = await runtime(t);
  const { id } = await api.createStateMonitor({ homey, body: { ...body, continuityMinutes: '' } });
  const edit = (continuityMinutes) => api.updateStateMonitor({ homey, params: { id }, body: { continuityMinutes } });
  await say(false); await say(true); await pass(5); await say(false);
  assert.equal(fired.length, 2);
  await assert.rejects(edit('soon'), /continuity/);
  await edit('10');
  await say(true); await pass(5); await say(false); await pass(5);
  await edit('30'); await pass(10);
  assert.equal(fired.length, 3, 'still within the longer time');
  await pass(16);
  assert.deepEqual(fired.at(-1), ['finished', 5]);
  await say(true); await pass(5); await say(false); await pass(5);
  await edit('0');
  assert.deepEqual(fired.at(-1), ['finished', 5]);
});

test('a pause that was going when the app stopped still ends', async (t) => {
  const { app, homey, fired, say, pass } = await runtime(t);
  const monitor = await api.createStateMonitor({ homey, body: { ...body, continuityMinutes: 15 } });
  await say(false); await say(true); await pass(5);
  monitor.pendingStandbySince = Date.now();
  await app._watchState(monitor);
  await pass(16);
  assert.equal(fired.at(-1)[0], 'finished');
});
