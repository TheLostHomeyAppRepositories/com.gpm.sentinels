'use strict';

// What the chosen devices of a zone used, added up. Every number is a difference between two readings of a device's own
// meter (meter_power, a counter that only goes up), booked to the local day of the reading: measured, never calculated
// from power. Pure, like the engines. Each chosen device has a short key ("k1"), because its days are kept with the settings.
const { localDateKey, recentLocalDayStarts, HISTORY_RETENTION_DAYS } = require('./time');

const PERIOD_DAYS = { day: 1, week: 7, month: 30 };
const STEP = 1e-4; // kWh; a smaller difference waits in the counter instead of being rounded away
const isEnergyCapability = (id) => /^meter_power(\.|$)/.test(String(id));

function dayOf(monitor, date) {
  const last = monitor.days[monitor.days.length - 1];
  if (last?.date === date) return last;
  const day = { date, kwh: {} };
  monitor.days.push(day);
  if (monitor.days.length > HISTORY_RETENTION_DAYS) monitor.days.splice(0, monitor.days.length - HISTORY_RETENTION_DAYS);
  return day;
}

// How much the counter went up since the last reading. A counter that drops was reset, and counts on from there; one that
// is back above its old value at the next reading only stumbled (a plug that says 0 while it starts), so the whole of its
// total is not booked as use of today.
function increase(meter, value) {
  const { counted, before } = meter;
  if (value < counted) {
    if (before === undefined) meter.before = counted;
    meter.counted = value;
    return 0;
  }
  if (before === undefined || value === counted) return value - counted;
  delete meter.before;
  if (value < before) return value - counted;
  meter.counted = before;
  return value - before;
}

// One reading of a meter. `resumed` is the first one after the app (or the device) was away: what was used meanwhile counts
// only when the day has not changed, since nobody knows which day the rest belongs to. Returns the kWh booked.
function recordEnergy(monitor, key, value, timestamp, timeZone, { resumed = false } = {}) {
  if (!Number.isFinite(value)) return 0;
  const date = localDateKey(new Date(timestamp), timeZone);
  const meter = monitor.meters[key];
  if (!meter || (resumed && meter.date !== date)) {
    monitor.meters[key] = { counted: value, date };
    return 0;
  }
  meter.date = date;
  const booked = Math.floor((increase(meter, value) + 1e-9) / STEP) * STEP;
  if (booked <= 0) return 0;
  meter.counted += booked;
  const day = dayOf(monitor, date);
  day.kwh[key] = Number(((day.kwh[key] || 0) + booked).toFixed(4));
  return booked;
}

const sum = (values) => Number(values.reduce((total, value) => total + value, 0).toFixed(3));

// Local calendar days: today, or the last 7 or 30 with today. The biggest user first.
function zoneEnergy(monitor, period, timeZone, now = Date.now()) {
  const dates = recentLocalDayStarts(new Date(now), PERIOD_DAYS[period] || 1, timeZone).map((start) => localDateKey(new Date(start), timeZone));
  const byDate = new Map(monitor.days.map((day) => [day.date, day.kwh]));
  const meters = monitor.items.filter((item) => isEnergyCapability(item.capability));
  const items = meters.map((item) => ({ key: item.key, name: item.name, missing: Boolean(item.missing), energy: sum(dates.map((date) => byDate.get(date)?.[item.key] || 0)) }))
    .sort((a, b) => b.energy - a.energy || a.name.localeCompare(b.name));
  const days = dates.map((date) => ({ date, energy: sum(meters.map((item) => byDate.get(date)?.[item.key] || 0)) }));
  return { energy: sum(items.map((item) => item.energy)), items, days };
}

// Whether today's total has just passed the limit: true once a day.
function passedLimit(monitor, timeZone, now) {
  if (monitor.energyLimit === null) return false;
  const today = localDateKey(new Date(now), timeZone);
  if (monitor.alertedOn === today || zoneEnergy(monitor, 'day', timeZone, now).energy <= monitor.energyLimit) return false;
  monitor.alertedOn = today;
  return true;
}

module.exports = { isEnergyCapability, recordEnergy, zoneEnergy, passedLimit };
