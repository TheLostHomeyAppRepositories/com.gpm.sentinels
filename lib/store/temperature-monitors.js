'use strict';

// Temperature monitors in the store. Methods are mixed into SentinelStore's prototype (see lib/store.js), so `this` is the store.
const { NORMAL } = require('../temperature-engine');
const { DEFAULT_TEMPERATURE_MESSAGES, applyMonitorIdentity, newId } = require('./common');
const { DEFAULT_DELAY_MINUTES, DEFAULT_STALE_MINUTES, numberOrNull, checkLimits, minutes, clearLive } = require('./limits');
const { linkedIdOf, applyLink } = require('./linked');

const TEMPLATES = { messageTemplateTooWarm: 'tooWarm', messageTemplateTooCold: 'tooCold', messageTemplateNormalized: 'normalized', messageTemplateSilent: 'silent', messageTemplateNoEffect: 'noEffect' };

module.exports = {
  // Without limits it only keeps the history (and what a linked appliance does to it).
  createTemperatureMonitor({ device, capability = 'measure_temperature', minTemperature, maxTemperature, delayMinutes, staleMinutes, linkedMonitorId, linkedDeviceName, name, auxiliaryCapabilities = [], ...templates }) {
    if (!device?.id) throw new Error('Select a valid device.');
    const min = numberOrNull(minTemperature);
    const max = numberOrNull(maxTemperature);
    checkLimits(min, max);
    if (Object.values(this.data.temperatureMonitors).some((item) => item.deviceId === device.id && item.capability === capability)) throw new Error('This device already has a temperature monitor for this capability.');
    const monitor = {
      id: newId('temperature'), name: name?.trim() || device.name, deviceId: device.id, deviceName: device.name, capability, auxiliaryCapabilities,
      minTemperature: min, maxTemperature: max, delayMinutes: minutes(delayMinutes, DEFAULT_DELAY_MINUTES), staleMinutes: minutes(staleMinutes, DEFAULT_STALE_MINUTES),
      state: NORMAL, eventSince: null, eventMin: null, eventMax: null, pendingSince: null, pendingType: null, pendingMin: null, pendingMax: null,
      silentSince: null, lastSample: null, battery: null, events: [], periods: [], dailySummaries: [], runs: []
    };
    applyLink(monitor, linkedIdOf(this, linkedMonitorId), linkedDeviceName);
    for (const [field, key] of Object.entries(TEMPLATES)) monitor[field] = templates[field] ?? DEFAULT_TEMPERATURE_MESSAGES[key];
    this.data.temperatureMonitors[monitor.id] = monitor;
    return monitor;
  },
  // A limit left out stays as it is; a blank one is removed.
  updateTemperatureMonitor(monitor, { minTemperature, maxTemperature, delayMinutes, staleMinutes, linkedMonitorId, linkedDeviceName, ...templates } = {}) {
    const min = minTemperature === undefined ? monitor.minTemperature : numberOrNull(minTemperature);
    const max = maxTemperature === undefined ? monitor.maxTemperature : numberOrNull(maxTemperature);
    checkLimits(min, max);
    const delay = minutes(delayMinutes, monitor.delayMinutes);
    const stale = minutes(staleMinutes, monitor.staleMinutes);
    applyLink(monitor, linkedIdOf(this, linkedMonitorId, monitor.linkedMonitorId ?? null), linkedDeviceName);
    Object.assign(monitor, { minTemperature: min, maxTemperature: max, delayMinutes: delay, staleMinutes: stale });
    for (const field of Object.keys(TEMPLATES)) if (templates[field] !== undefined) monitor[field] = templates[field];
    return monitor;
  },
  // Another device: its battery, silence, any alert in progress and what was learned from its values belonged to the old one.
  updateTemperatureMonitorIdentity(monitor, changes = {}) {
    applyMonitorIdentity(monitor, changes);
    if (changes.device) { clearLive(monitor); monitor.runs = []; }
    return monitor;
  },
  resetTemperatureMonitor(monitor) {
    this._assertHistoryWritable();
    monitor.periods = [];
    monitor.dailySummaries = [];
    monitor.events = [];
    monitor.runs = [];
    clearLive(monitor);
    return monitor;
  }
};
