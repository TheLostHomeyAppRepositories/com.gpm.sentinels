'use strict';

// Range monitors in the store. Methods are mixed into SentinelStore's prototype (see lib/store.js), so `this` is the store.
const { NORMAL } = require('../range-engine');
const { DEFAULT_RANGE_MESSAGES, applyMonitorIdentity, newId } = require('./common');
const { DEFAULT_DELAY_MINUTES, DEFAULT_STALE_MINUTES, numberOrNull, checkLimits, minutes, clearLive } = require('./limits');
const { linkedIdOf, applyLink } = require('./linked');

const TEMPLATES = { messageTemplateTooHigh: 'tooHigh', messageTemplateTooLow: 'tooLow', messageTemplateNormalized: 'normalized', messageTemplateSilent: 'silent', messageTemplateNoEffect: 'noEffect' };

// The unit Homey gives a capability is a text, or one text per language.
function unitOf(device, capability) {
  const units = device?.capabilitiesObj?.[capability]?.units;
  return String((units && typeof units === 'object' ? units.en : units) || '').trim();
}

module.exports = {
  // Without limits it only keeps the history.
  createRangeMonitor({ device, capability, minValue, maxValue, delayMinutes, staleMinutes, linkedMonitorId, linkedDeviceName, name, auxiliaryCapabilities = [], ...templates }) {
    if (!device?.id) throw new Error('Select a valid device.');
    const min = numberOrNull(minValue);
    const max = numberOrNull(maxValue);
    checkLimits(min, max);
    if (Object.values(this.data.rangeMonitors).some((item) => item.deviceId === device.id && item.capability === capability)) throw new Error('This device already has a range monitor for this capability.');
    const monitor = {
      id: newId('range'), name: name?.trim() || device.name, deviceId: device.id, deviceName: device.name, capability, unit: unitOf(device, capability), auxiliaryCapabilities,
      minValue: min, maxValue: max, delayMinutes: minutes(delayMinutes, DEFAULT_DELAY_MINUTES), staleMinutes: minutes(staleMinutes, DEFAULT_STALE_MINUTES),
      runs: [],
      state: NORMAL, events: [], periods: [], dailySummaries: []
    };
    applyLink(monitor, linkedIdOf(this, linkedMonitorId), linkedDeviceName);
    clearLive(monitor);
    for (const [field, key] of Object.entries(TEMPLATES)) monitor[field] = templates[field] ?? DEFAULT_RANGE_MESSAGES[key];
    this.data.rangeMonitors[monitor.id] = monitor;
    return monitor;
  },
  // What is left out stays as it is; a blank limit is removed.
  updateRangeMonitor(monitor, { minValue, maxValue, delayMinutes, staleMinutes, linkedMonitorId, linkedDeviceName, ...templates } = {}) {
    const min = minValue === undefined ? monitor.minValue : numberOrNull(minValue);
    const max = maxValue === undefined ? monitor.maxValue : numberOrNull(maxValue);
    checkLimits(min, max);
    const delay = minutes(delayMinutes, monitor.delayMinutes);
    const stale = minutes(staleMinutes, monitor.staleMinutes);
    const linked = linkedIdOf(this, linkedMonitorId, monitor.linkedMonitorId ?? null);
    applyLink(monitor, linked, linkedDeviceName);
    Object.assign(monitor, { minValue: min, maxValue: max, delayMinutes: delay, staleMinutes: stale });
    for (const field of Object.keys(TEMPLATES)) if (templates[field] !== undefined) monitor[field] = templates[field];
    return monitor;
  },
  updateRangeMonitorIdentity(monitor, changes = {}) {
    applyMonitorIdentity(monitor, changes);
    if (changes.device) { clearLive(monitor); monitor.runs = []; monitor.unit = unitOf(changes.device, monitor.capability); }
    return monitor;
  },
  resetRangeMonitor(monitor) {
    this._assertHistoryWritable();
    Object.assign(monitor, { periods: [], dailySummaries: [], events: [], runs: [] });
    clearLive(monitor);
    return monitor;
  }
};
