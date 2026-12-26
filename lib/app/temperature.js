'use strict';

// Temperature monitors at runtime: subscribing, sampling, noticing a sensor that went silent, and reacting.
// Methods are mixed into StatisticTrackerApp's prototype (see app.js), so `this` is the app.
const { humanDuration } = require('../activity-engine');
const { TOO_WARM } = require('../temperature-engine');
const { noteReading } = require('../linked-runs');
const { renderMessage, formatFixed } = require('../message-template');
const { localTimeText } = require('../time');
const { reportedAt } = require('../reported-at');
const { num, TEMPERATURE_REFRESH_MS } = require('./constants');

module.exports = {
  // The gateway hands over the value Homey already holds with the time of now. After a restart that value can be days old
  // (a sensor with a flat battery), so its own time is used.
  async _watchTemperature(monitor) {
    let initial = true;
    await this.gateway.subscribeCapabilities(monitor.id, monitor.deviceId, monitor.capability, monitor.auxiliaryCapabilities || [], async (temperature, timestamp, device) => {
      const at = initial ? reportedAt(device, monitor.capability, timestamp) ?? timestamp : timestamp;
      await this._temperatureSample(monitor, temperature, at, device);
    });
    initial = false;
    // Without waiting for the next check: a sensor that is silent already shows as such.
    await this._handleTemperatureEvents(monitor, this.temperatureEngine.tick(monitor, Date.now()));
    await this._followLinkedDevice(monitor);
  },

  async _temperatureSample(monitor, temperature, timestamp, device) {
    if (!Number.isFinite(temperature)) return;
    const battery = device?.capabilitiesObj?.measure_battery?.value;
    if (Number.isFinite(battery)) monitor.battery = battery;
    noteReading(monitor, temperature, timestamp);
    const events = this.temperatureEngine.processSample(monitor, { temperature, timestamp });
    this._debug(() => [`[${monitor.name}] sample ${temperature} °C -> ${monitor.state}`]);
    await this._handleTemperatureEvents(monitor, events);
  },

  // Once a minute. The device is read again only when nothing was heard for a while, at most every ten minutes.
  async _checkTemperatureMonitors(now = Date.now()) {
    this._temperatureRefreshedAt ||= new Map();
    for (const monitor of Object.values(this.store.data.temperatureMonitors)) {
      if (monitor.deviceMissing) continue;
      try {
        const quiet = now - (monitor.lastSample?.timestamp ?? 0) > TEMPERATURE_REFRESH_MS;
        if (quiet && now - (this._temperatureRefreshedAt.get(monitor.id) ?? 0) >= TEMPERATURE_REFRESH_MS) {
          this._temperatureRefreshedAt.set(monitor.id, now);
          await this._refreshTemperature(monitor, now);
        }
        const events = this.temperatureEngine.tick(monitor, now);
        if (events.length) await this._handleTemperatureEvents(monitor, events);
        await this._checkLinkedRun(monitor, now, (event, tokens) => this._temperatureWithoutEffect(monitor, event, tokens));
      } catch (error) {
        this.error(`[${monitor.name}] temperature check failed`, error);
      }
    }
  },

  async _refreshTemperature(monitor, now) {
    const device = await this.gateway.getDevice(monitor.deviceId).catch(() => null);
    const at = device && reportedAt(device, monitor.capability, now);
    if (at) await this._temperatureSample(monitor, device.capabilitiesObj?.[monitor.capability]?.value, at, device);
  },

  async _temperatureWithoutEffect(monitor, event, tokens) {
    const data = { ...tokens, temperature: event.value };
    const message = renderMessage(monitor.messageTemplateNoEffect ?? this._defaultWording().temperatureMessageDefaults.noEffect, data);
    this._logEvent(message);
    await this.temperatureCards.noEffect.trigger({ ...data, message }, { monitorId: monitor.id });
  },

  async _handleTemperatureEvents(monitor, events) {
    this._scheduleSave();
    for (const event of events) {
      const time = (timestamp) => localTimeText(timestamp, this._getTimezone());
      const base = { device: monitor.deviceName, monitor: monitor.name, temperature: event.temperature, time: time(event.timestamp), timestamp: new Date(event.timestamp).toISOString() };
      const battery = Number.isFinite(monitor.battery) ? monitor.battery : undefined;
      const send = async (card, template, tokens) => {
        const message = renderMessage(template, { ...tokens, battery });
        this._logEvent(message);
        await card.trigger({ ...tokens, message }, { monitorId: monitor.id });
      };
      if (event.type === 'started') {
        this.log(`[${monitor.name}] ${event.eventType === TOO_WARM ? 'too warm' : 'too cold'} (${event.temperature} °C, limit ${event.limit} °C)`);
        const duration = (event.timestamp - event.since) / 1000;
        await send(this.temperatureCards.outOfRange, event.eventType === TOO_WARM ? monitor.messageTemplateTooWarm : monitor.messageTemplateTooCold,
          { ...base, event_type: event.eventType, limit: event.limit, duration, duration_human: humanDuration(duration) });
      } else if (event.type === 'normalized') {
        this.log(`[${monitor.name}] temperature back to normal (${humanDuration(event.duration)}, ${formatFixed(num(event.minTemperature), 1)} to ${formatFixed(num(event.maxTemperature), 1)} °C)`);
        await send(this.temperatureCards.normalized, monitor.messageTemplateNormalized, {
          ...base, event_type: event.previousEventType, duration: num(event.duration), duration_human: humanDuration(event.duration),
          min_temperature: num(event.minTemperature), max_temperature: num(event.maxTemperature)
        });
      } else if (event.type === 'silent') {
        this.log(`[${monitor.name}] no reading since ${time(event.silentSince)}`);
        const duration = (event.timestamp - event.silentSince) / 1000;
        await send(this.temperatureCards.silent, monitor.messageTemplateSilent, { ...base, last_reading: time(event.silentSince), duration, duration_human: humanDuration(duration) });
      } else if (event.type === 'reporting') this.log(`[${monitor.name}] reporting again (${event.temperature} °C)`);
    }
  }
};
