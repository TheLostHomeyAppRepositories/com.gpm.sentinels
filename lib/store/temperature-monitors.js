'use strict';

// Temperature monitors in the store, under their own names; what they do is in limits.js. Methods are mixed into SentinelStore's
// prototype (see lib/store.js), so `this` is the store.
const { TEMPERATURE } = require('../limit-kinds');
const { createLimitMonitor, updateLimitMonitor, moveLimitMonitor, clearLimitMonitor } = require('./limits');

module.exports = {
  createTemperatureMonitor({ capability = 'measure_temperature', ...settings }) { return createLimitMonitor(this, TEMPERATURE, { capability, ...settings }); },
  updateTemperatureMonitor(monitor, settings = {}) { return updateLimitMonitor(this, TEMPERATURE, monitor, settings); },
  updateTemperatureMonitorIdentity(monitor, changes = {}) { return moveLimitMonitor(TEMPERATURE, monitor, changes); },
  resetTemperatureMonitor(monitor) {
    this._assertHistoryWritable();
    return clearLimitMonitor(monitor);
  }
};
