'use strict';

// Range monitors in the store, under their own names; what they do is in limits.js. Methods are mixed into SentinelStore's
// prototype (see lib/store.js), so `this` is the store.
const { RANGE } = require('../limit-kinds');
const { createLimitMonitor, updateLimitMonitor, moveLimitMonitor, clearLimitMonitor } = require('./limits');

module.exports = {
  createRangeMonitor(settings) { return createLimitMonitor(this, RANGE, settings); },
  updateRangeMonitor(monitor, settings = {}) { return updateLimitMonitor(this, RANGE, monitor, settings); },
  updateRangeMonitorIdentity(monitor, changes = {}) { return moveLimitMonitor(RANGE, monitor, changes); },
  resetRangeMonitor(monitor) {
    this._assertHistoryWritable();
    return clearLimitMonitor(monitor);
  }
};
