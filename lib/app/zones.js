'use strict';

// Zone monitors at runtime: the energy the chosen devices of a zone used, added up, and its temperature, humidity and
// other readings side by side. Methods are mixed into StatisticTrackerApp's prototype (see app.js), so `this` is the app.
const { resumeWithRetry } = require('../resume');
const { isNotFoundError } = require('../availability');
const { isRangeCapability } = require('../range-engine');
const { reportedAt } = require('../reported-at');
const { renderMessage } = require('../message-template');
const { localTimeText } = require('../time');
const { isEnergyCapability, recordEnergy, zoneEnergy, passedLimit } = require('../zone-energy');
const { MONITOR_MISSING_ATTEMPTS, SUMMARY_CACHE_MS } = require('./constants');

const OLD_MS = 3 * 60 * 60 * 1000; // a reading older than this is not shown as the value of now
const REFRESH_MS = 60 * 60 * 1000;
const isZoneReading = (id) => /^measure_temperature(\.|$)/.test(id) || isRangeCapability(id);
const ownerOf = (monitor, item) => `${monitor.id}:${item.key}`;

module.exports = {
  // The items as ticked in Settings ("<device id>|<capability>"), looked up. One already in the monitor is taken over as it
  // is, so a device that is gone for now does not block an edit.
  async _zoneItemsFrom(ids, current = []) {
    const devices = new Map();
    const items = [];
    for (const id of Array.isArray(ids) ? ids : []) {
      const [deviceId, capability] = String(id).split('|');
      const kept = current.find((item) => item.deviceId === deviceId && item.capability === capability);
      if (kept) { items.push(kept); continue; }
      if (!devices.has(deviceId)) devices.set(deviceId, await this.gateway.getDevice(deviceId));
      const device = devices.get(deviceId);
      if (!device?.capabilities.includes(capability) || !(isEnergyCapability(capability) || isZoneReading(capability))) throw new Error('Choose energy meters and measurements of existing devices.');
      const { title, units } = device.capabilitiesObj?.[capability] || {};
      const text = (value) => String((value && typeof value === 'object' ? value.en : value) || '').trim();
      items.push({ deviceId, deviceName: device.name, capability, name: capability.includes('.') && text(title) ? `${device.name} (${text(title)})` : device.name, unit: text(units) });
    }
    return items;
  },

  async _createZoneMonitor({ name, zoneName, items, energyLimit }) {
    const monitor = this.store.createZoneMonitor({ name, zoneName, energyLimit, items: await this._zoneItemsFrom(items) });
    await this.store.save();
    this.log(`[${monitor.name}] zone monitor created (${monitor.items.length} items)`);
    this._startZoneMonitor(monitor);
    return monitor;
  },

  async updateZoneMonitorSettings(monitor, { name, items, energyLimit }) {
    const before = monitor.items;
    this.store.updateZoneMonitor(monitor, { name, energyLimit, ...(items === undefined ? {} : { items: await this._zoneItemsFrom(items, monitor.items) }) });
    before.filter((item) => !monitor.items.includes(item)).forEach((item) => this._unwatchZoneItem(monitor, item));
    monitor.items.filter((item) => !before.includes(item)).forEach((item) => this._resumeZoneItem(monitor, item));
    await this.store.save();
    await this._checkZoneLimit(monitor);
    return monitor;
  },

  async removeZoneMonitor(monitor) {
    monitor.items.forEach((item) => this._unwatchZoneItem(monitor, item));
    delete this.store.data.zoneMonitors[monitor.id];
    await this.store.save();
    this.log(`[${monitor.name}] zone monitor deleted`);
  },

  async resetZoneMonitorStats(monitor) {
    this.store.resetZoneMonitor(monitor);
    await this.store.save();
  },

  _startZoneMonitor(monitor) { monitor.items.forEach((item) => this._resumeZoneItem(monitor, item)); },

  _unwatchZoneItem(monitor, item) { this.gateway.unsubscribeCapabilities(ownerOf(monitor, item), item.deviceId, item.capability, []); },

  // Each item is watched on its own: one device that is gone or not ready does not stop the others.
  _resumeZoneItem(monitor, item) {
    const flag = (missing) => {
      if (Boolean(item.missing) === missing) return;
      item.missing = missing;
      this.log(`[${monitor.name}] ${item.deviceName} is ${missing ? 'no longer' : 'back'} in Homey`);
      this._scheduleSave();
    };
    resumeWithRetry({
      label: `[${monitor.name}] ${item.name}`,
      start: () => this._watchZoneItem(monitor, item),
      isStillWanted: () => this.store.data.zoneMonitors[monitor.id] === monitor && monitor.items.includes(item) && !item.missing,
      schedule: (fn, ms) => this.homey.setTimeout(fn, ms),
      log: (message) => this.log(message),
      error: (message) => this.error(message),
      shouldGiveUp: (failure, attempt) => isNotFoundError(failure) && attempt >= MONITOR_MISSING_ATTEMPTS - 1,
      onGiveUp: () => flag(true),
      onStarted: () => flag(false),
      onAbandoned: () => this._unwatchZoneItem(monitor, item)
    });
  },

  // The first value is what Homey already holds, with its own time (see _watchTemperature).
  async _watchZoneItem(monitor, item) {
    let first = true;
    await this.gateway.subscribeCapabilities(ownerOf(monitor, item), item.deviceId, item.capability, [], async (value, timestamp, device) => {
      const resumed = first;
      first = false;
      if (!Number.isFinite(value)) return;
      if (isEnergyCapability(item.capability)) {
        recordEnergy(monitor, item.key, value, timestamp, this._getTimezone(), { resumed });
        await this._checkZoneLimit(monitor, timestamp);
      } else {
        monitor.readings[item.key] = { value, timestamp: (resumed ? reportedAt(device, item.capability, timestamp) : null) ?? timestamp };
      }
      this._scheduleSave();
    });
    first = false;
  },

  // A steady value is not always sent again: a device Homey has heard from since still vouches for it.
  async _refreshZoneReadings(now = Date.now()) {
    for (const monitor of Object.values(this.store.data.zoneMonitors)) {
      for (const item of monitor.items) {
        const reading = monitor.readings[item.key];
        if (item.missing || !reading || now - reading.timestamp < REFRESH_MS) continue;
        const device = await this.gateway.getDevice(item.deviceId).catch(() => null);
        const value = device?.capabilitiesObj?.[item.capability]?.value;
        const at = device && reportedAt(device, item.capability, now);
        if (Number.isFinite(value) && at > reading.timestamp) { monitor.readings[item.key] = { value, timestamp: at }; this._scheduleSave(); }
      }
    }
  },

  // Called with the full device list of the availability scan: what is gone is flagged, what is back is watched again.
  _checkZoneDevices(present) {
    for (const monitor of Object.values(this.store.data.zoneMonitors)) {
      for (const item of monitor.items) {
        if (!present.has(item.deviceId)) {
          if (!item.missing) { item.missing = true; this.log(`[${monitor.name}] ${item.deviceName} is no longer in Homey`); this._scheduleSave(); }
        } else if (item.missing) { item.missing = false; this._scheduleSave(); this._resumeZoneItem(monitor, item); }
      }
    }
  },

  async _checkZoneLimit(monitor, now = Date.now()) {
    const timeZone = this._getTimezone();
    if (!passedLimit(monitor, timeZone, now)) return;
    const { energy, items } = zoneEnergy(monitor, 'day', timeZone, now);
    const tokens = { monitor: monitor.name, energy, limit: monitor.energyLimit, largest_device: items[0].name, largest_energy: items[0].energy, time: localTimeText(now, timeZone), timestamp: new Date(now).toISOString() };
    const message = renderMessage(this._defaultWording().zoneMessageDefaults.energyAbove, tokens);
    this.log(`[${monitor.name}] ${energy} kWh today, above the limit of ${monitor.energyLimit} kWh`);
    this._logEvent(message);
    this._scheduleSave();
    await this.zoneCards.energyAbove.trigger({ ...tokens, message }, { monitorId: monitor.id });
  },

  // What the card, the list and the widget show.
  _zoneSummary(monitor, period, now = Date.now()) {
    const { energy, items, days } = zoneEnergy(monitor, period, this._getTimezone(), now);
    const readings = monitor.items.filter((item) => !isEnergyCapability(item.capability)).map((item) => {
      const reading = monitor.readings[item.key];
      return {
        name: item.name, capability: item.capability, unit: item.unit, missing: Boolean(item.missing),
        value: reading?.value ?? null, timestamp: reading?.timestamp ?? null, old: !reading || Boolean(item.missing) || now - reading.timestamp > OLD_MS
      };
    });
    return { id: monitor.id, name: monitor.name, zoneName: monitor.zoneName, period, energy, meters: items.length, energyItems: items, dailyBreakdown: days, readings, energyLimit: monitor.energyLimit };
  },

  getZoneMonitorsSummary(rawPeriod) {
    const period = ['day', 'week', 'month'].includes(rawPeriod) ? rawPeriod : 'day';
    return this._cached(`zone:${period}`, SUMMARY_CACHE_MS, () => Object.values(this.store.data.zoneMonitors).map((monitor) => ({
      ...this._zoneSummary(monitor, period),
      dailyBreakdown: this._zoneSummary(monitor, period === 'month' ? 'month' : 'week').dailyBreakdown,
      items: monitor.items.map((item) => ({ id: `${item.deviceId}|${item.capability}`, name: item.name }))
    })));
  }
};
