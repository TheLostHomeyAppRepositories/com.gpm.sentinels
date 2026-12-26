'use strict';
// The Settings page is tested against the fixtures of test/settings-harness/homey.js. A field only the fixtures have
// passes there and is missing on a real Homey: the Edit forms once lacked the device of the monitor that way, and saving
// one moved it to the first device of the list. So the app's own lists must send every field the fixtures have.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fakeApp, memoryStore } = require('./helpers/fake-app');

function fixtures() {
  let homey;
  const window = { addEventListener: (event, run) => run() };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'settings-harness/homey.js'), 'utf8'), { window, onHomeyReady: (value) => { homey = value; }, setTimeout: (run) => run() });
  return (route) => { let list; homey.api('GET', route, (error, result) => { list = result; }); return list; };
}

const LISTS = {
  '/monitors': ['monitors', 'measure_power', 'getMonitorsSummary'],
  '/state-monitors': ['stateMonitors', 'alarm_contact', 'getStateMonitorsSummary'],
  '/voltage-monitors': ['voltageMonitors', 'measure_voltage', 'getVoltageMonitorsSummary'],
  '/temperature-monitors': ['temperatureMonitors', 'measure_temperature', 'getTemperatureMonitorsSummary'],
  '/range-monitors': ['rangeMonitors', 'measure_humidity', 'getRangeMonitorsSummary']
};

for (const [route, [collection, capability, summary]] of Object.entries(LISTS)) {
  test(`GET ${route} sends every field of the Settings fixtures, with the monitor's own device`, async () => {
    const app = fakeApp({ store: await memoryStore() });
    app.store.data[collection].m = { id: 'm', name: 'M', deviceId: 'its-own', deviceName: 'Own', capability, auxiliaryCapabilities: [], state: 'STANDBY', periods: [], cycles: [], events: [], dailySummaries: [], runs: [], totals: {} };
    const [sent] = app[summary]('day');
    const missing = [...new Set(fixtures()(route).flatMap((item) => Object.keys(item)))].filter((key) => !(key in sent));
    assert.deepEqual(missing, []);
    assert.deepEqual([sent.deviceId, sent.capability], ['its-own', capability]);
  });
}
