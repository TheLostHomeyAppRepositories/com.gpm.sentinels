'use strict';

// Zone monitors in the store: a name, the chosen devices of the zone, and what they used per day. Methods are mixed into
// SentinelStore's prototype (see lib/store.js), so `this` is the store.
const { newId } = require('./common');
const { numberOrNull } = require('./limits');

const ITEMS_MAX = 40;

function limitOf(value) {
  const limit = numberOrNull(value);
  if (limit !== null && !(Number.isFinite(limit) && limit > 0)) throw new Error('The energy limit must be a number greater than zero.');
  return limit;
}

function checkItems(items) {
  if (!items.length) throw new Error('Choose at least one item.');
  if (items.length > ITEMS_MAX) throw new Error(`Choose at most ${ITEMS_MAX} items.`);
}

module.exports = {
  // `items`: [{ deviceId, deviceName, capability, name, unit }].
  createZoneMonitor({ name, zoneName, items, energyLimit }) {
    const label = String(name || '').trim() || String(zoneName || '').trim();
    if (!label) throw new Error('Choose a zone.');
    const limit = limitOf(energyLimit);
    checkItems(items);
    const monitor = { id: newId('zone'), name: label, zoneName: String(zoneName || ''), items: [], nextKey: 1, energyLimit: limit, alertedOn: null, meters: {}, readings: {}, days: [] };
    this._setZoneItems(monitor, items);
    this.data.zoneMonitors[monitor.id] = monitor;
    return monitor;
  },
  updateZoneMonitor(monitor, { name, items, energyLimit } = {}) {
    if (name !== undefined && !String(name).trim()) throw new Error('Enter a name for the monitor.');
    const limit = energyLimit === undefined ? monitor.energyLimit : limitOf(energyLimit);
    if (items) checkItems(items);
    if (name !== undefined) monitor.name = String(name).trim();
    if (limit !== monitor.energyLimit) monitor.alertedOn = null;
    monitor.energyLimit = limit;
    if (items) this._setZoneItems(monitor, items);
    return monitor;
  },
  // An item that stays keeps its history. One taken out takes its history along: it is mostly a second meter of the same
  // appliance, which should not have counted.
  _setZoneItems(monitor, items) {
    const same = (a, b) => a.deviceId === b.deviceId && a.capability === b.capability;
    const next = [];
    for (const item of items) {
      if (next.some((other) => same(other, item))) continue;
      const kept = monitor.items.find((other) => same(other, item));
      if (kept) next.push(kept);
      else { next.push({ ...item, key: `k${monitor.nextKey}` }); monitor.nextKey += 1; }
    }
    for (const { key } of monitor.items.filter((item) => !next.includes(item))) {
      delete monitor.meters[key];
      delete monitor.readings[key];
      monitor.days.forEach((day) => { delete day.kwh[key]; });
    }
    monitor.items = next;
  },
  // The counters stay, so it goes on from now without a gap.
  resetZoneMonitor(monitor) {
    Object.assign(monitor, { days: [], alertedOn: null });
    return monitor;
  }
};
