'use strict';

// Temperature monitors (a fridge, a freezer or a room) under their own names; what they do is in limits.js.
// Methods are mixed into StatisticTrackerApp's prototype (see app.js), so `this` is the app.
const { TEMPERATURE } = require('../limit-kinds');

module.exports = {
  async _watchTemperature(monitor) { await this._watchLimit(TEMPERATURE, monitor); },
  async _checkTemperatureMonitors(now = Date.now()) { await this._checkLimitMonitors(TEMPERATURE, now); },
  async _createTemperatureMonitor({ capability, ...settings }) {
    return this._createLimitMonitor(TEMPERATURE, { ...settings, capability: capability || 'measure_temperature' }, (fields) => this.store.createTemperatureMonitor(fields));
  },
  async updateTemperatureMonitorSettings(monitor, settings) { return this._updateLimitSettings(TEMPERATURE, monitor, settings, (item, fields) => this.store.updateTemperatureMonitor(item, fields)); },
  async updateTemperatureMonitorIdentity(monitor, change = {}) { return this._updateLimitIdentity(TEMPERATURE, monitor, change); },
  async resetTemperatureMonitorStats(monitor) { await this._resetLimitMonitor(TEMPERATURE, monitor); },
  async removeTemperatureMonitor(monitor) { await this._removeLimitMonitor(TEMPERATURE, monitor); }
};
