'use strict';

// What the Temperature and Range monitors share in the store: reading the limits and times typed in Settings, and
// clearing what belongs to the device being watched now.
const { NORMAL } = require('../limit-engine');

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

module.exports = { DEFAULT_DELAY_MINUTES, DEFAULT_STALE_MINUTES, numberOrNull, checkLimits, minutes, clearLive };
