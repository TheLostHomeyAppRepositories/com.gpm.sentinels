'use strict';

// Temperature monitors in the store. Methods are mixed into SentinelStore's prototype (see lib/store.js), so `this` is the store.
const { NORMAL } = require('../temperature-engine');
const { DEFAULT_TEMPERATURE_MESSAGES, applyMonitorIdentity, newId } = require('./common');

const DEFAULT_DELAY_MINUTES = 30;
const DEFAULT_STALE_MINUTES = 180;
const TEMPLATES = { messageTemplateTooWarm: 'tooWarm', messageTemplateTooCold: 'tooCold', messageTemplateNormalized: 'normalized', messageTemplateSilent: 'silent' };

// A number typed in Settings: a decimal comma and the longer minus sign some keyboards write are accepted. Blank is null.
function numberOrNull(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().replace(',', '.').replace('\u2212', '-');
  return text === '' ? null : Number(text);
}

function checkLimits(min, max) {
  if (min === null && max === null) throw new Error('Set a minimum or a maximum temperature.');
  if ([min, max].some((value) => value !== null && !Number.isFinite(value))) throw new Error('The temperature limits must be numbers.');
  if (min !== null && max !== null && min >= max) throw new Error('The minimum must be less than the maximum.');
}

function minutes(value, fallback) {
  const number = numberOrNull(value);
  if (number === null) return fallback;
  if (!Number.isFinite(number) || number < 0) throw new Error('The times must be numbers greater than or equal to zero.');
  return number;
}

module.exports = {
  createTemperatureMonitor({ device, capability = 'measure_temperature', minTemperature, maxTemperature, delayMinutes, staleMinutes, name, auxiliaryCapabilities = [], ...templates }) {
    if (!device?.id) throw new Error('Select a valid device.');
    const min = numberOrNull(minTemperature);
    const max = numberOrNull(maxTemperature);
    checkLimits(min, max);
    if (Object.values(this.data.temperatureMonitors).some((item) => item.deviceId === device.id && item.capability === capability)) throw new Error('This device already has a temperature monitor for this capability.');
    const monitor = {
      id: newId('temperature'), name: name?.trim() || device.name, deviceId: device.id, deviceName: device.name, capability, auxiliaryCapabilities,
      minTemperature: min, maxTemperature: max, delayMinutes: minutes(delayMinutes, DEFAULT_DELAY_MINUTES), staleMinutes: minutes(staleMinutes, DEFAULT_STALE_MINUTES),
      state: NORMAL, eventSince: null, eventMin: null, eventMax: null, pendingSince: null, pendingType: null, pendingMin: null, pendingMax: null,
      silentSince: null, lastSample: null, battery: null, events: [], periods: [], dailySummaries: []
    };
    for (const [field, key] of Object.entries(TEMPLATES)) monitor[field] = templates[field] ?? DEFAULT_TEMPERATURE_MESSAGES[key];
    this.data.temperatureMonitors[monitor.id] = monitor;
    return monitor;
  },
  // A limit left out stays as it is; a blank one is removed.
  updateTemperatureMonitor(monitor, { minTemperature, maxTemperature, delayMinutes, staleMinutes, ...templates } = {}) {
    const min = minTemperature === undefined ? monitor.minTemperature : numberOrNull(minTemperature);
    const max = maxTemperature === undefined ? monitor.maxTemperature : numberOrNull(maxTemperature);
    checkLimits(min, max);
    const delay = minutes(delayMinutes, monitor.delayMinutes);
    const stale = minutes(staleMinutes, monitor.staleMinutes);
    Object.assign(monitor, { minTemperature: min, maxTemperature: max, delayMinutes: delay, staleMinutes: stale });
    for (const field of Object.keys(TEMPLATES)) if (templates[field] !== undefined) monitor[field] = templates[field];
    return monitor;
  },
  // Another device: its battery, silence and any alert in progress belonged to the old one.
  updateTemperatureMonitorIdentity(monitor, changes = {}) {
    applyMonitorIdentity(monitor, changes);
    if (changes.device) clearLive(monitor);
    return monitor;
  },
  resetTemperatureMonitor(monitor) {
    this._assertHistoryWritable();
    monitor.periods = [];
    monitor.dailySummaries = [];
    monitor.events = [];
    clearLive(monitor);
    return monitor;
  }
};

function clearLive(monitor) {
  Object.assign(monitor, { state: NORMAL, eventSince: null, eventMin: null, eventMax: null, pendingSince: null, pendingType: null, pendingMin: null, pendingMax: null, silentSince: null, lastSample: null, battery: null });
}
