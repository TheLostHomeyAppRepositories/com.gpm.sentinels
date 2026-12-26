'use strict';

// Temperature and Range monitors at runtime: subscribing, sampling, noticing a sensor that went silent, reacting, and
// creating, changing and removing them. `kind` says in what the two differ (lib/limit-kinds.js); temperature.js and range.js
// give these methods their names. Mixed into StatisticTrackerApp's prototype (see app.js), so `this` is the app.
const { humanDuration } = require('../activity-engine');
const { noteReading } = require('../linked-runs');
const { renderMessage } = require('../message-template');
const { localTimeText } = require('../time');
const { reportedAt } = require('../reported-at');
const { num, TEMPERATURE_REFRESH_MS } = require('./constants');

// A capability without a unit (pH) would leave a hole where the message has %unit%.
const withoutUnitGap = (message, unit) => (unit ? message : message.replace(/ {2,}/g, ' ').replace(/ ([).,])/g, '$1'));

module.exports = {
  // The gateway hands over the value Homey already holds with the time of now. After a restart that value can be days old
  // (a sensor with a flat battery), so its own time is used.
  async _watchLimit(kind, monitor) {
    let initial = true;
    await this.gateway.subscribeCapabilities(monitor.id, monitor.deviceId, monitor.capability, monitor.auxiliaryCapabilities || [], async (value, timestamp, device) => {
      const at = initial ? reportedAt(device, monitor.capability, timestamp) ?? timestamp : timestamp;
      await this._limitSample(kind, monitor, value, at, device);
    });
    initial = false;
    // Without waiting for the next check: a sensor that is silent already shows as such.
    await this._handleLimitEvents(kind, monitor, this[kind.engine].tick(monitor, Date.now()));
    await this._followLinkedDevice(monitor);
  },

  async _limitSample(kind, monitor, value, timestamp, device) {
    if (!Number.isFinite(value)) return;
    const battery = device?.capabilitiesObj?.measure_battery?.value;
    if (Number.isFinite(battery)) monitor.battery = battery;
    noteReading(monitor, value, timestamp);
    const events = this[kind.engine].processSample(monitor, { [kind.names.value]: value, timestamp });
    this._debug(() => [`[${monitor.name}] sample ${kind.show(value, kind.unit(monitor))} -> ${monitor.state}`]);
    await this._handleLimitEvents(kind, monitor, events);
  },

  // Once a minute. The device is read again only when nothing was heard for a while, at most every ten minutes.
  async _checkLimitMonitors(kind, now) {
    this._limitRefreshedAt ||= new Map();
    for (const monitor of Object.values(this.store.data[kind.collection])) {
      if (monitor.deviceMissing) continue;
      try {
        const quiet = now - (monitor.lastSample?.timestamp ?? 0) > TEMPERATURE_REFRESH_MS;
        if (quiet && now - (this._limitRefreshedAt.get(monitor.id) ?? 0) >= TEMPERATURE_REFRESH_MS) {
          this._limitRefreshedAt.set(monitor.id, now);
          await this._refreshLimit(kind, monitor, now);
        }
        const events = this[kind.engine].tick(monitor, now);
        if (events.length) await this._handleLimitEvents(kind, monitor, events);
        await this._checkLinkedRun(monitor, now, (event, tokens) => this._limitWithoutEffect(kind, monitor, event, tokens));
      } catch (error) {
        this.error(`[${monitor.name}] ${kind.label} check failed`, error);
      }
    }
  },

  async _refreshLimit(kind, monitor, now) {
    const device = await this.gateway.getDevice(monitor.deviceId).catch(() => null);
    const at = device && reportedAt(device, monitor.capability, now);
    if (at) await this._limitSample(kind, monitor, device.capabilitiesObj?.[monitor.capability]?.value, at, device);
  },

  async _limitWithoutEffect(kind, monitor, event, tokens) {
    const data = { ...tokens, [kind.names.value]: event.value, ...(kind.unitToken && { unit: monitor.unit }) };
    const message = withoutUnitGap(renderMessage(monitor.messageTemplateNoEffect ?? this._defaultWording()[kind.wording].noEffect, data), kind.unit(monitor));
    this._logEvent(message);
    await this[kind.cards].noEffect.trigger({ ...data, message }, { monitorId: monitor.id });
  },

  async _handleLimitEvents(kind, monitor, events) {
    this._scheduleSave();
    const { value: valueKey, min, max, high } = kind.names;
    const cards = this[kind.cards];
    const unit = kind.unit(monitor);
    const time = (timestamp) => localTimeText(timestamp, this._getTimezone());
    for (const event of events) {
      const value = event[valueKey];
      const base = { device: monitor.deviceName, monitor: monitor.name, [valueKey]: value, ...(kind.unitToken && { unit }), time: time(event.timestamp), timestamp: new Date(event.timestamp).toISOString() };
      const battery = Number.isFinite(monitor.battery) ? monitor.battery : undefined;
      const send = async (card, template, duration, tokens) => {
        const all = { ...base, ...tokens, duration, duration_human: humanDuration(duration) };
        const message = withoutUnitGap(renderMessage(template, { ...all, battery }), unit);
        this._logEvent(message);
        await card.trigger({ ...all, message }, { monitorId: monitor.id });
      };
      if (event.type === 'started') {
        const isHigh = event.eventType === high;
        this.log(`[${monitor.name}] ${isHigh ? kind.highText : kind.lowText} (${kind.show(value, unit)}, limit ${kind.show(event.limit, unit)})`);
        await send(cards.outOfRange, monitor[isHigh ? kind.high : kind.low], (event.timestamp - event.since) / 1000, { event_type: event.eventType, limit: event.limit });
      } else if (event.type === 'normalized') {
        const [lowest, highest] = [num(event[min]), num(event[max])];
        this.log(`[${monitor.name}] ${kind.normalText} (${humanDuration(event.duration)}, ${kind.showSpan(lowest, highest, unit)})`);
        await send(cards.normalized, monitor.messageTemplateNormalized, num(event.duration), { event_type: event.previousEventType, [kind.minToken]: lowest, [kind.maxToken]: highest });
      } else if (event.type === 'silent') {
        this.log(`[${monitor.name}] no reading since ${time(event.silentSince)}`);
        await send(cards.silent, monitor.messageTemplateSilent, (event.timestamp - event.silentSince) / 1000, { last_reading: time(event.silentSince) });
      } else if (event.type === 'reporting') this.log(`[${monitor.name}] reporting again (${kind.show(value, unit)})`);
    }
  },

  // `create` is the store's own method for the kind.
  async _createLimitMonitor(kind, { deviceId, capability, ...settings }, create) {
    const selected = await this.gateway.getDevice(deviceId);
    if (!kind.accepts(capability) || !selected?.capabilities.includes(capability)) throw new Error(kind.unsuitable);
    const wording = this._defaultWording()[kind.wording];
    const templates = Object.fromEntries(Object.entries(kind.templates).map(([field, key]) => [field, wording[key]]));
    const monitor = create({ ...(await this._withLinkedDevice(settings)), device: selected, capability, auxiliaryCapabilities: this._auxiliaryCapabilitiesFor(selected, capability), ...templates });
    await this.store.save();
    this.log(`[${monitor.name}] ${kind.label} monitor created (device: ${selected.name}, capability: ${capability}, limits: ${monitor[kind.names.min] ?? '-'} to ${monitor[kind.names.max] ?? '-'} ${kind.unit(monitor)})`);
    await this._watchLimit(kind, monitor);
    return monitor;
  },

  async _updateLimitSettings(kind, monitor, settings, update) {
    update(monitor, await this._withLinkedDevice(settings, monitor));
    await this.store.save();
    await this._followLinkedDevice(monitor);
    const now = Date.now();
    await this._handleLimitEvents(kind, monitor, [...this[kind.engine].reevaluate(monitor, now), ...this[kind.engine].tick(monitor, now)]);
    return monitor;
  },

  async _updateLimitIdentity(kind, monitor, change) {
    return this._changeMonitorIdentity(kind.collection, monitor, change, {
      validate: (selected) => { if (!selected?.capabilities.includes(monitor.capability)) throw new Error(`The selected device doesn't have the ${monitor.capability} capability.`); },
      duplicateMessage: `A ${kind.label} monitor already uses this device and capability.`,
      afterMove: () => { this._limitRefreshedAt?.delete(monitor.id); }
    });
  },

  async _removeLimitMonitor(kind, monitor) {
    this._limitRefreshedAt?.delete(monitor.id);
    await this._removeMonitorOf(kind.collection, monitor);
    await this._followLinkedDevice(monitor, { removed: true });
  },

  // Cleared, it reads the sensor again at the next check instead of waiting for it to report.
  async _resetLimitMonitor(kind, monitor) {
    this._limitRefreshedAt?.delete(monitor.id);
    await this._resetMonitorOf(kind.collection, monitor);
  }
};
