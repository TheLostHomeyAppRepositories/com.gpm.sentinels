'use strict';

// Range monitors (any other number a device measures) under their own names; what they do is in limits.js.
// Methods are mixed into StatisticTrackerApp's prototype (see app.js), so `this` is the app.
const { RANGE } = require('../limit-kinds');

module.exports = {
  async _watchRange(monitor) { await this._watchLimit(RANGE, monitor); },
  async _checkRangeMonitors(now = Date.now()) { await this._checkLimitMonitors(RANGE, now); },
  async _createRangeMonitor(settings) { return this._createLimitMonitor(RANGE, settings, (fields) => this.store.createRangeMonitor(fields)); },
  async updateRangeMonitorSettings(monitor, settings) { return this._updateLimitSettings(RANGE, monitor, settings, (item, fields) => this.store.updateRangeMonitor(item, fields)); },
  async updateRangeMonitorIdentity(monitor, change = {}) { return this._updateLimitIdentity(RANGE, monitor, change); },
  async resetRangeMonitorStats(monitor) { await this._resetLimitMonitor(RANGE, monitor); },
  async removeRangeMonitor(monitor) { await this._removeLimitMonitor(RANGE, monitor); }
};
