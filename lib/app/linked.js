'use strict';

// What changes a sensor's value, at runtime: a Temperature or Range monitor linked to an Activity or State monitor, or
// straight to a device that turns on and off. Its runs are noted (see lib/linked-runs.js) and one that has no effect fires a
// Flow card. Methods are mixed into StatisticTrackerApp's prototype (see app.js), so `this` is the app.
const { runStarted, runFinished, runLost, runDiscarded, isRunning, settleRun, dueMarks, checkRun, usualEffect, runStatistics } = require('../linked-runs');
const { humanDuration, ACTIVE } = require('../activity-engine');
const { isNotFoundError } = require('../availability');
const { localTimeText } = require('../time');
const { DEVICE_LINK } = require('../store/linked');

const RETRY_MS = 10 * 60 * 1000;
const linkedDeviceId = (monitor) => (String(monitor.linkedMonitorId || '').startsWith(DEVICE_LINK) ? monitor.linkedMonitorId.slice(DEVICE_LINK.length) : null);
const ownerOf = (monitor) => `link:${monitor.id}`;
const round = (value) => Math.round(value * 100) / 100;

module.exports = {
  // The monitor it is linked to, or { name } for a device; null when there is none, or it was deleted since.
  _linkedMonitorOf(monitor) {
    if (linkedDeviceId(monitor)) return { name: monitor.linkedDeviceName };
    const id = monitor.linkedMonitorId;
    return id ? this.store.data.monitors[id] || this.store.data.stateMonitors[id] || null : null;
  },

  // Settings with a device chosen as the cause: checked, and its name kept to show. Unchanged is not checked again: it may be
  // gone by now, which must not block an edit of the limits.
  async _withLinkedDevice(settings, monitor = null) {
    const id = linkedDeviceId(settings);
    if (!id || settings.linkedMonitorId === monitor?.linkedMonitorId) return settings;
    const device = await this.gateway.getDevice(id);
    if (!device?.capabilities.includes('onoff')) throw new Error('Select a device that turns on and off.');
    return { ...settings, linkedDeviceName: device.name };
  },

  // An Activity or State monitor moved to another device: what the old one did says nothing about the new one.
  _forgetLinkedRuns(sourceId) {
    for (const monitor of [...Object.values(this.store.data.temperatureMonitors || {}), ...Object.values(this.store.data.rangeMonitors || {})]) if (monitor.linkedMonitorId === sourceId) monitor.runs = [];
  },

  // Called for every run of an Activity or State monitor.
  _noteLinkedRun(sourceId, type, timestamp) {
    for (const monitor of [...Object.values(this.store.data.temperatureMonitors || {}), ...Object.values(this.store.data.rangeMonitors || {})]) {
      if (monitor.linkedMonitorId !== sourceId) continue;
      if (type === 'started') runStarted(monitor, timestamp); else runFinished(monitor, timestamp);
    }
  },

  // Makes the on/off subscription match what the monitor is linked to: called when it starts, changes or goes, and once
  // a minute, so a device that was not ready yet is tried again. A trouble with the linked device never stops the sensor's own.
  async _followLinkedDevice(monitor, { removed = false, now = Date.now() } = {}) {
    this._linkedDevices ||= new Map();
    const current = this._linkedDevices.get(monitor.id);
    const wanted = removed ? null : linkedDeviceId(monitor);
    if (current && current.deviceId === wanted && (current.following || now < current.retryAt)) return;
    if (current?.following) this.gateway.unsubscribeCapabilities(ownerOf(monitor), current.deviceId, 'onoff', []);
    this._linkedDevices.delete(monitor.id);
    if (!wanted) return;
    const link = { deviceId: wanted, following: true, on: null };
    this._linkedDevices.set(monitor.id, link);
    try {
      await this.gateway.subscribeCapabilities(ownerOf(monitor), wanted, 'onoff', [], async (value, timestamp) => this._linkedDeviceTurned(monitor, link, Boolean(value), timestamp));
      // Changed or deleted while it was being subscribed.
      if (this._linkedDevices.get(monitor.id) !== link && this._linkedDevices.get(monitor.id)?.deviceId !== wanted) this.gateway.unsubscribeCapabilities(ownerOf(monitor), wanted, 'onoff', []);
    } catch (error) {
      Object.assign(link, { following: false, retryAt: now + RETRY_MS });
      this.log(`[${monitor.name}] cannot follow ${monitor.linkedDeviceName}${isNotFoundError(error) ? ': it is no longer in Homey' : `, trying again later: ${error.message}`}`);
    }
  },

  // The first value is how the device was found, not a moment it turned: a run already going goes on, and one that ended
  // unseen is closed without a value.
  _linkedDeviceTurned(monitor, link, on, timestamp) {
    if (this._linkedDevices.get(monitor.id) !== link || link.on === on) return;
    const found = link.on === null;
    link.on = on;
    if (found) { if (!on) runLost(monitor); return; }
    if (on) runStarted(monitor, timestamp); else runFinished(monitor, timestamp);
    this._scheduleSave();
  },

  // Whether what it is linked to is really on. The app keeps the last thing it heard, and a device that dropped out never
  // says it stopped, so the device is read before a run is noted or judged (at most four times a run). Null: a State monitor
  // is waiting to see whether a pause is the end, so not now.
  async _linkedSourceIsOn(monitor, source) {
    const directId = linkedDeviceId(monitor);
    const link = this._linkedDevices?.get(monitor.id);
    if (directId ? !(link?.following && link.on) : source.deviceMissing || source.state !== ACTIVE) return false;
    if (source.pendingStandbySince) return null;
    const device = await this.gateway.getDevice(directId || source.deviceId).catch(() => null);
    return Boolean(device) && device.available !== false && !(directId && device.capabilitiesObj?.onoff?.value === false);
  },

  // Once a minute, from the monitor's own check. `react` fires the card of the monitor's kind.
  async _checkLinkedRun(monitor, now, react) {
    await this._followLinkedDevice(monitor, { now });
    const source = this._linkedMonitorOf(monitor);
    if (!source) return;
    let event = null;
    if (dueMarks(monitor, now).length) {
      const on = await this._linkedSourceIsOn(monitor, source);
      if (on) event = checkRun(monitor, now);
      else if (on === false) {
        runDiscarded(monitor);
        this.log(`[${monitor.name}] cannot tell whether ${source.name} is still on, so this run does not count`);
      }
      if (on !== null) this._scheduleSave();
    }
    if (settleRun(monitor, now)) this._scheduleSave();
    if (!event) return;
    const duration = event.minutes * 60;
    this.log(`[${monitor.name}] ${source.name} has been on for ${humanDuration(duration)} without its usual effect (${round(event.change)}, usually ${round(event.usualChange)})`);
    await react(event, {
      device: monitor.deviceName, monitor: monitor.name, source: source.name, change: round(event.change), usual_change: round(event.usualChange),
      duration, duration_human: humanDuration(duration), time: localTimeText(now, this._getTimezone()), timestamp: new Date(now).toISOString()
    });
  },

  // For the lists, the widget and the statistics card.
  _linkedSummary(monitor) {
    const source = this._linkedMonitorOf(monitor);
    if (!source) return { linkedName: null, runCount: 0, usualStart: null, usualStop: null, effect: null };
    return { linkedName: source.name, ...runStatistics(monitor), effect: { ...usualEffect(monitor), running: isRunning(monitor) } };
  }
};
