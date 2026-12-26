'use strict';

// Range monitors at runtime: subscribing, sampling, noticing a sensor that went silent, and reacting.
// Methods are mixed into StatisticTrackerApp's prototype (see app.js), so `this` is the app.
const { humanDuration } = require('../activity-engine');
const { TOO_HIGH } = require('../range-engine');
const { noteReading } = require('../linked-runs');
const { renderMessage, formatReading } = require('../message-template');
const { localTimeText } = require('../time');
const { reportedAt } = require('../reported-at');
const { num, TEMPERATURE_REFRESH_MS } = require('./constants');

// A capability without a unit (pH) would leave a hole where the message has %unit%.
const withoutUnitGap = (message, unit) => (unit ? message : message.replace(/ {2,}/g, ' ').replace(/ ([).,])/g, '$1'));

module.exports = {
  // The value Homey already holds comes with the time of now; its own time is used instead (see _watchTemperature).
  async _watchRange(monitor) {
    let initial = true;
    await this.gateway.subscribeCapabilities(monitor.id, monitor.deviceId, monitor.capability, monitor.auxiliaryCapabilities || [], async (value, timestamp, device) => {
      const at = initial ? reportedAt(device, monitor.capability, timestamp) ?? timestamp : timestamp;
      await this._rangeSample(monitor, value, at, device);
    });
    initial = false;
    await this._handleRangeEvents(monitor, this.rangeEngine.tick(monitor, Date.now()));
    await this._followLinkedDevice(monitor);
  },

  async _rangeSample(monitor, value, timestamp, device) {
    if (!Number.isFinite(value)) return;
    const battery = device?.capabilitiesObj?.measure_battery?.value;
    if (Number.isFinite(battery)) monitor.battery = battery;
    noteReading(monitor, value, timestamp);
    const events = this.rangeEngine.processSample(monitor, { value, timestamp });
    this._debug(() => [`[${monitor.name}] sample ${formatReading(value, monitor.unit)} -> ${monitor.state}`]);
    await this._handleRangeEvents(monitor, events);
  },

  // Once a minute. The device is read again only when nothing was heard for a while, at most every ten minutes.
  async _checkRangeMonitors(now = Date.now()) {
    this._rangeRefreshedAt ||= new Map();
    for (const monitor of Object.values(this.store.data.rangeMonitors)) {
      if (monitor.deviceMissing) continue;
      try {
        const quiet = now - (monitor.lastSample?.timestamp ?? 0) > TEMPERATURE_REFRESH_MS;
        if (quiet && now - (this._rangeRefreshedAt.get(monitor.id) ?? 0) >= TEMPERATURE_REFRESH_MS) {
          this._rangeRefreshedAt.set(monitor.id, now);
          await this._refreshRange(monitor, now);
        }
        const events = this.rangeEngine.tick(monitor, now);
        if (events.length) await this._handleRangeEvents(monitor, events);
        await this._checkLinkedRun(monitor, now, (event, tokens) => this._rangeWithoutEffect(monitor, event, tokens));
      } catch (error) {
        this.error(`[${monitor.name}] range check failed`, error);
      }
    }
  },

  async _refreshRange(monitor, now) {
    const device = await this.gateway.getDevice(monitor.deviceId).catch(() => null);
    const at = device && reportedAt(device, monitor.capability, now);
    if (at) await this._rangeSample(monitor, device.capabilitiesObj?.[monitor.capability]?.value, at, device);
  },

  async _rangeWithoutEffect(monitor, event, tokens) {
    const data = { ...tokens, value: event.value, unit: monitor.unit };
    const message = withoutUnitGap(renderMessage(monitor.messageTemplateNoEffect ?? this._defaultWording().rangeMessageDefaults.noEffect, data), monitor.unit);
    this._logEvent(message);
    await this.rangeCards.noEffect.trigger({ ...data, message }, { monitorId: monitor.id });
  },

  async _handleRangeEvents(monitor, events) {
    this._scheduleSave();
    const { unit } = monitor;
    for (const event of events) {
      const time = (timestamp) => localTimeText(timestamp, this._getTimezone());
      const base = { device: monitor.deviceName, monitor: monitor.name, value: event.value, unit, time: time(event.timestamp), timestamp: new Date(event.timestamp).toISOString() };
      const battery = Number.isFinite(monitor.battery) ? monitor.battery : undefined;
      const send = async (card, template, tokens) => {
        const message = withoutUnitGap(renderMessage(template, { ...tokens, battery }), unit);
        this._logEvent(message);
        await card.trigger({ ...tokens, message }, { monitorId: monitor.id });
      };
      if (event.type === 'started') {
        const high = event.eventType === TOO_HIGH;
        this.log(`[${monitor.name}] ${high ? 'too high' : 'too low'} (${formatReading(event.value, unit)}, limit ${formatReading(event.limit, unit)})`);
        const duration = (event.timestamp - event.since) / 1000;
        await send(this.rangeCards.outOfRange, high ? monitor.messageTemplateTooHigh : monitor.messageTemplateTooLow,
          { ...base, event_type: event.eventType, limit: event.limit, duration, duration_human: humanDuration(duration) });
      } else if (event.type === 'normalized') {
        this.log(`[${monitor.name}] back in range (${humanDuration(event.duration)}, ${formatReading(event.minValue, unit)} to ${formatReading(event.maxValue, unit)})`);
        await send(this.rangeCards.normalized, monitor.messageTemplateNormalized, {
          ...base, event_type: event.previousEventType, duration: num(event.duration), duration_human: humanDuration(event.duration), min_value: num(event.minValue), max_value: num(event.maxValue)
        });
      } else if (event.type === 'silent') {
        this.log(`[${monitor.name}] no reading since ${time(event.silentSince)}`);
        const duration = (event.timestamp - event.silentSince) / 1000;
        await send(this.rangeCards.silent, monitor.messageTemplateSilent, { ...base, last_reading: time(event.silentSince), duration, duration_human: humanDuration(duration) });
      } else if (event.type === 'reporting') this.log(`[${monitor.name}] reporting again (${formatReading(event.value, unit)})`);
    }
  }
};
