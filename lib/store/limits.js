'use strict';

// Temperature and Range monitors in the store: creating, changing and clearing them, with the limits and times typed in
// Settings. `kind` says in what the two differ (lib/limit-kinds.js).
const { NORMAL } = require('../limit-engine');
const { applyMonitorIdentity, newId } = require('./common');
const { linkedIdOf, applyLink } = require('./linked');
const WORDING = require('../../locales/en.json');

const DEFAULT_DELAY_MINUTES = 30;
const DEFAULT_STALE_MINUTES = 180;

// A number typed in Settings: a decimal comma and the longer minus sign some keyboards write are accepted. Blank is null.
function numberOrNull(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().replace(',', '.').replace('\u2212', '-');
  return text === '' ? null : Number(text);
}

function checkLimits(min, max) {
  if ([min, max].some((value) => value !== null && !Number.isFinite(value))) throw new Error('The limits must be numbers.');
  if (min !== null && max !== null && min >= max) throw new Error('The minimum must be less than the maximum.');
}

function minutes(value, fallback) {
  const number = numberOrNull(value);
  if (number === null) return fallback;
  if (!Number.isFinite(number) || number < 0) throw new Error('The times must be numbers greater than or equal to zero.');
  return number;
}

function clearLive(monitor) {
  Object.assign(monitor, { state: NORMAL, eventSince: null, eventMin: null, eventMax: null, pendingSince: null, pendingType: null, pendingMin: null, pendingMax: null, silentSince: null, lastSample: null, battery: null, recentReadings: [] });
}

// The unit Homey gives a capability is a text, or one text per language.
function unitOf(device, capability) {
  const units = device?.capabilitiesObj?.[capability]?.units;
  return String((units && typeof units === 'object' ? units.en : units) || '').trim();
}

// Without limits it only keeps the history (and what a linked appliance does to it).
function createLimitMonitor(store, kind, { device, capability, delayMinutes, staleMinutes, linkedMonitorId, linkedDeviceName, name, auxiliaryCapabilities = [], ...fields }) {
  if (!device?.id) throw new Error('Select a valid device.');
  const min = numberOrNull(fields[kind.names.min]);
  const max = numberOrNull(fields[kind.names.max]);
  checkLimits(min, max);
  const monitors = store.data[kind.collection];
  if (Object.values(monitors).some((item) => item.deviceId === device.id && item.capability === capability)) throw new Error(`This device already has a ${kind.label} monitor for this capability.`);
  const monitor = {
    id: newId(kind.label), name: name?.trim() || device.name, deviceId: device.id, deviceName: device.name, capability, auxiliaryCapabilities,
    [kind.names.min]: min, [kind.names.max]: max, delayMinutes: minutes(delayMinutes, DEFAULT_DELAY_MINUTES), staleMinutes: minutes(staleMinutes, DEFAULT_STALE_MINUTES),
    events: [], periods: [], dailySummaries: [], runs: []
  };
  if (kind.unitToken) monitor.unit = unitOf(device, capability);
  applyLink(monitor, linkedIdOf(store, linkedMonitorId), linkedDeviceName);
  clearLive(monitor);
  for (const [field, key] of Object.entries(kind.templates)) monitor[field] = fields[field] ?? WORDING[kind.wording][key];
  monitors[monitor.id] = monitor;
  return monitor;
}

// What is left out stays as it is; a blank limit is removed. Everything is checked before anything changes.
function updateLimitMonitor(store, kind, monitor, { delayMinutes, staleMinutes, linkedMonitorId, linkedDeviceName, ...fields }) {
  const [min, max] = [kind.names.min, kind.names.max].map((key) => (fields[key] === undefined ? monitor[key] : numberOrNull(fields[key])));
  checkLimits(min, max);
  const delay = minutes(delayMinutes, monitor.delayMinutes);
  const stale = minutes(staleMinutes, monitor.staleMinutes);
  applyLink(monitor, linkedIdOf(store, linkedMonitorId, monitor.linkedMonitorId ?? null), linkedDeviceName);
  Object.assign(monitor, { [kind.names.min]: min, [kind.names.max]: max, delayMinutes: delay, staleMinutes: stale });
  for (const field of Object.keys(kind.templates)) if (fields[field] !== undefined) monitor[field] = fields[field];
  return monitor;
}

// Another device: its battery, silence, any alert in progress and what was learned from its values belonged to the old one.
function moveLimitMonitor(kind, monitor, changes) {
  applyMonitorIdentity(monitor, changes);
  if (changes.device) {
    clearLive(monitor);
    monitor.runs = [];
    if (kind.unitToken) monitor.unit = unitOf(changes.device, monitor.capability);
  }
  return monitor;
}

function clearLimitMonitor(monitor) {
  Object.assign(monitor, { periods: [], dailySummaries: [], events: [], runs: [] });
  clearLive(monitor);
  return monitor;
}

module.exports = { numberOrNull, createLimitMonitor, updateLimitMonitor, moveLimitMonitor, clearLimitMonitor };
