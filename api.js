'use strict';

const { GROUP_TYPES } = require('./lib/groups');
const { setDecimalComma } = require('./lib/message-template');
const { LANGUAGES } = require('./lib/wording');

// How old the device list may be before opening the page triggers a new read of it.
const DEVICE_LIST_MAX_AGE_MS = 5 * 60 * 1000;

// A group needs two devices that still exist, and ids picked from an open form can be gone by the time it is saved.
const DEVICES_GONE_MESSAGE = 'Fewer than two of the selected devices still exist. Select at least two devices.';

// Group create/update validate members against the loaded device list. On a cold start the list
// isn't there yet: ask for it and say so instead of reporting a misleading "select two devices".
function loadedDevices(homey) {
  const directory = homey.app.directory;
  if (!directory.hasLoaded()) {
    directory.request(DEVICE_LIST_MAX_AGE_MS);
    throw new Error('The device list is still loading. Try again in a few seconds.');
  }
  return directory.list();
}

// (Re)starts the live watch of a group after it was created or its members/type changed. Subscribing
// touches the Homey API, which a route must not do itself, so it runs in app context and the route does
// not wait for it (the watch retries on its own if the devices are not ready).
function watchGroupInApp(homey, groupId) {
  homey.app.inAppContext(() => {
    const group = homey.app.store.data.groups[groupId];
    if (group) homey.app._startGroupWatch(group);
  }).catch((error) => homey.app.error('Could not start watching group', error));
}

module.exports = {
  // The full device list is read on demand: this only asks the app to (re)load it in the background
  // and answers with what is loaded now (empty on the very first call); the page polls
  // getDevicesStatus and asks again once it reports the list loaded.
  async getDevices({ homey }) {
    homey.app.directory.request(DEVICE_LIST_MAX_AGE_MS);
    return homey.app.directory.list();
  },
  async getDevicesStatus({ homey }) {
    return homey.app.directory.status();
  },
  async getAvailabilityWatchdogs({ homey }) {
    return Object.values(homey.app.store.data.availabilityWatchdogs);
  },
  async createAvailabilityWatchdog({ homey, body }) {
    return homey.app.inAppContext(() => homey.app._createAvailabilityWatchdog({ deviceId: body.deviceId, thresholdHours: Number(body.thresholdHours), ignoreUnavailable: body.ignoreUnavailable === true || body.ignoreUnavailable === 'true' }));
  },
  async getAvailabilityScan({ homey }) {
    return homey.app.getAvailabilityScanSummary();
  },
  async runAvailabilityScan({ homey }) {
    return homey.app.inAppContext(() => homey.app.runAvailabilityScanNow());
  },
  async setAvailabilityExclusion({ homey, body }) {
    return homey.app.setAvailabilityExclusion(body || {});
  },
  async getMessageSettings({ homey }) {
    return homey.app.store.getMessageSettings();
  },
  // What the Settings page needs to offer the language choice and to fill the message boxes: the language in use, the
  // languages to choose from, and every ready-made sentence in that language (groups, Activity, State and Voltage monitors).
  async getDefaultWording({ homey }) {
    const wording = homey.app._defaultWording();
    return {
      language: homey.app._messageLanguage(), languages: LANGUAGES, messageWording: wording.messageWording, groupConjunction: wording.groupConjunction,
      activityMessageDefaults: wording.activityMessageDefaults, stateMessageDefaults: wording.stateMessageDefaults, voltageMessageDefaults: wording.voltageMessageDefaults,
      temperatureMessageDefaults: wording.temperatureMessageDefaults, rangeMessageDefaults: wording.rangeMessageDefaults
    };
  },
  // Which Flow triggers cover each monitor, zone and group. Asks Homey, so it runs in app context.
  async getFlowAlerts({ homey }) {
    return homey.app.inAppContext(() => homey.app.getFlowAlerts());
  },
  // The Diagnostics tab: read-only, from what the app already has in memory.
  async getDiagnostics({ homey }) {
    return homey.app.getDiagnostics();
  },
  async getLogSettings({ homey }) {
    return homey.app.store.getLogSettings();
  },
  async setLogSettings({ homey, body }) {
    const settings = homey.app.store.updateLogSettings(body);
    await homey.app.store.save();
    homey.app.log(`detailed log ${settings.verbose ? 'on' : 'off'}`);
    return settings;
  },
  async setMessageSettings({ homey, body }) {
    const settings = homey.app.store.updateMessageSettings(body);
    setDecimalComma(settings.decimalComma); // takes effect for the next message rendered
    await homey.app.store.save();
    return settings;
  },
  async getAvailabilitySettings({ homey }) {
    return homey.app.store.getAvailabilitySettings();
  },
  async setAvailabilitySettings({ homey, body }) {
    const settings = homey.app.store.updateAvailabilitySettings(body);
    await homey.app.store.save();
    return settings;
  },
  async cleanupAvailabilityWatchdogs({ homey }) {
    const removed = homey.app.store.removeMissingWatchdogs();
    if (removed) await homey.app.store.save();
    return { removed };
  },
  async deleteAvailabilityWatchdog({ homey, params }) {
    const item = homey.app.store.data.availabilityWatchdogs[params.deviceId];
    if (!item) throw new Error('Watchdog not found.');
    await homey.app.removeAvailabilityWatchdog(params.deviceId);
    return { ok: true };
  },
  async getGroups({ homey }) {
    return Object.values(homey.app.store.data.groups);
  },
  async getMonitorsSummary({ homey, query }) {
    return homey.app.getMonitorsSummary(query.period);
  },
  async getStandbyRanking({ homey, query }) {
    return homey.app.getStandbyRanking(query.period);
  },
  async getUsagePattern({ homey, params, query }) {
    return homey.app.getUsagePattern(params.id, query.period);
  },
  async createActivityMonitor({ homey, body }) {
    return homey.app.inAppContext(() => homey.app._createActivityMonitor({ deviceId: body.deviceId, capability: body.capability, threshold: body.threshold, name: body.name }));
  },
  async deleteMonitor({ homey, params }) {
    const item = homey.app.store.data.monitors[params.id];
    if (!item) throw new Error('Monitor not found.');
    await homey.app.removeMonitor(item);
    return { ok: true };
  },
  async resetMonitor({ homey, params }) {
    const item = homey.app.store.data.monitors[params.id];
    if (!item) throw new Error('Monitor not found.');
    await homey.app.resetMonitorStats(item);
    return { ok: true };
  },
  async rebuildMonitorHistory({ homey, params }) {
    const item = homey.app.store.data.monitors[params.id];
    if (!item) throw new Error('Monitor not found.');
    return homey.app.inAppContext(() => homey.app.rebuildHistoryFromInsights(item));
  },
  async updateMonitor({ homey, params, body }) {
    const item = homey.app.store.data.monitors[params.id];
    if (!item) throw new Error('Monitor not found.');
    const settings = { threshold: body.threshold, continuityMinutes: body.continuityMinutes, minConfirmationSeconds: body.minConfirmationSeconds };
    // Tried on a copy first: the rename or device move below is saved at once, so a bad number must fail before it.
    homey.app.store.updateMonitorSettings({ ...item }, settings);
    await homey.app.inAppContext(async () => {
      if (body.name !== undefined || body.deviceId !== undefined) await homey.app.updateActivityMonitorIdentity(item, body);
      await homey.app.updateActivityMonitorSettings(item, settings);
    });
    return item;
  },
  async updateMonitorMessages({ homey, params, body }) {
    const item = homey.app.store.data.monitors[params.id];
    if (!item) throw new Error('Monitor not found.');
    const { messageTemplateStarted, messageTemplateFinished } = body;
    homey.app.store.updateMonitorMessages(item, { messageTemplateStarted, messageTemplateFinished });
    await homey.app.store.save();
    return item;
  },
  async getVoltageMonitorsSummary({ homey, query }) {
    return homey.app.getVoltageMonitorsSummary(query.period);
  },
  async createVoltageMonitor({ homey, body }) {
    return homey.app.inAppContext(() => homey.app._createVoltageMonitor({ deviceId: body.deviceId, capability: body.capability, minVoltage: body.minVoltage, maxVoltage: body.maxVoltage, name: body.name, stabilizationMinutes: body.stabilizationMinutes }));
  },
  async deleteVoltageMonitor({ homey, params }) {
    const item = homey.app.store.data.voltageMonitors[params.id];
    if (!item) throw new Error('Voltage monitor not found.');
    await homey.app.removeVoltageMonitor(item);
    return { ok: true };
  },
  async resetVoltageMonitor({ homey, params }) {
    const item = homey.app.store.data.voltageMonitors[params.id];
    if (!item) throw new Error('Voltage monitor not found.');
    await homey.app.resetVoltageMonitorStats(item);
    return { ok: true };
  },
  async updateVoltageMonitor({ homey, params, body }) {
    const item = homey.app.store.data.voltageMonitors[params.id];
    if (!item) throw new Error('Voltage monitor not found.');
    const range = { minVoltage: body.minVoltage, maxVoltage: body.maxVoltage, stabilizationMinutes: body.stabilizationMinutes };
    homey.app.store.updateVoltageMonitor({ ...item }, range); // on a copy, same reason as updateMonitor
    await homey.app.inAppContext(async () => {
      if (body.name !== undefined || body.deviceId !== undefined) await homey.app.updateVoltageMonitorIdentity(item, body);
      await homey.app.updateVoltageMonitorRange(item, range);
    });
    return item;
  },
  async updateVoltageMonitorMessages({ homey, params, body }) {
    const item = homey.app.store.data.voltageMonitors[params.id];
    if (!item) throw new Error('Voltage monitor not found.');
    const { messageTemplateUndervoltage, messageTemplateOvervoltage, messageTemplateNormalized } = body;
    homey.app.store.updateVoltageMonitor(item, { messageTemplateUndervoltage, messageTemplateOvervoltage, messageTemplateNormalized });
    await homey.app.store.save();
    return item;
  },
  async getTemperatureMonitorsSummary({ homey, query }) {
    return homey.app.getTemperatureMonitorsSummary(query.period);
  },
  async createTemperatureMonitor({ homey, body }) {
    const { deviceId, capability, name, minTemperature, maxTemperature, delayMinutes, staleMinutes, linkedMonitorId } = body;
    return homey.app.inAppContext(() => homey.app._createTemperatureMonitor({ deviceId, capability, name, minTemperature, maxTemperature, delayMinutes, staleMinutes, linkedMonitorId }));
  },
  async deleteTemperatureMonitor({ homey, params }) {
    await homey.app.removeTemperatureMonitor(homey.app._temperatureMonitor(params));
    return { ok: true };
  },
  async resetTemperatureMonitor({ homey, params }) {
    await homey.app.resetTemperatureMonitorStats(homey.app._temperatureMonitor(params));
    return { ok: true };
  },
  async updateTemperatureMonitor({ homey, params, body }) {
    const item = homey.app._temperatureMonitor(params);
    const { minTemperature, maxTemperature, delayMinutes, staleMinutes, linkedMonitorId } = body;
    const settings = { minTemperature, maxTemperature, delayMinutes, staleMinutes, linkedMonitorId };
    homey.app.store.updateTemperatureMonitor({ ...item }, settings); // on a copy, same reason as updateMonitor
    await homey.app.inAppContext(async () => {
      if (body.name !== undefined || body.deviceId !== undefined) await homey.app.updateTemperatureMonitorIdentity(item, body);
      await homey.app.updateTemperatureMonitorSettings(item, settings);
    });
    return item;
  },
  async updateTemperatureMonitorMessages({ homey, params, body }) {
    const item = homey.app._temperatureMonitor(params);
    const { messageTemplateTooWarm, messageTemplateTooCold, messageTemplateNormalized, messageTemplateSilent, messageTemplateNoEffect } = body;
    homey.app.store.updateTemperatureMonitor(item, { messageTemplateTooWarm, messageTemplateTooCold, messageTemplateNormalized, messageTemplateSilent, messageTemplateNoEffect });
    await homey.app.store.save();
    return item;
  },
  async getRangeMonitorsSummary({ homey, query }) {
    return homey.app.getRangeMonitorsSummary(query.period);
  },
  async createRangeMonitor({ homey, body }) {
    const { deviceId, capability, name, minValue, maxValue, delayMinutes, staleMinutes, linkedMonitorId } = body;
    return homey.app.inAppContext(() => homey.app._createRangeMonitor({ deviceId, capability, name, minValue, maxValue, delayMinutes, staleMinutes, linkedMonitorId }));
  },
  async deleteRangeMonitor({ homey, params }) {
    await homey.app.removeRangeMonitor(homey.app._rangeMonitor(params));
    return { ok: true };
  },
  async resetRangeMonitor({ homey, params }) {
    await homey.app.resetRangeMonitorStats(homey.app._rangeMonitor(params));
    return { ok: true };
  },
  async updateRangeMonitor({ homey, params, body }) {
    const item = homey.app._rangeMonitor(params);
    const { minValue, maxValue, delayMinutes, staleMinutes, linkedMonitorId } = body;
    const settings = { minValue, maxValue, delayMinutes, staleMinutes, linkedMonitorId };
    homey.app.store.updateRangeMonitor({ ...item }, settings); // on a copy, same reason as updateMonitor
    await homey.app.inAppContext(async () => {
      if (body.name !== undefined || body.deviceId !== undefined) await homey.app.updateRangeMonitorIdentity(item, body);
      await homey.app.updateRangeMonitorSettings(item, settings);
    });
    return item;
  },
  async updateRangeMonitorMessages({ homey, params, body }) {
    const item = homey.app._rangeMonitor(params);
    const { messageTemplateTooHigh, messageTemplateTooLow, messageTemplateNormalized, messageTemplateSilent, messageTemplateNoEffect } = body;
    homey.app.store.updateRangeMonitor(item, { messageTemplateTooHigh, messageTemplateTooLow, messageTemplateNormalized, messageTemplateSilent, messageTemplateNoEffect });
    await homey.app.store.save();
    return item;
  },
  async getZoneMonitorsSummary({ homey, query }) {
    return homey.app.getZoneMonitorsSummary(query.period);
  },
  async createZoneMonitor({ homey, body }) {
    const { name, zoneName, items, energyLimit } = body;
    return homey.app.inAppContext(() => homey.app._createZoneMonitor({ name, zoneName, items, energyLimit }));
  },
  async updateZoneMonitor({ homey, params, body }) {
    const item = homey.app._zoneMonitor(params);
    const { name, items, energyLimit } = body;
    return homey.app.inAppContext(() => homey.app.updateZoneMonitorSettings(item, { name, items, energyLimit }));
  },
  async resetZoneMonitor({ homey, params }) {
    await homey.app.resetZoneMonitorStats(homey.app._zoneMonitor(params));
    return { ok: true };
  },
  async deleteZoneMonitor({ homey, params }) {
    await homey.app.removeZoneMonitor(homey.app._zoneMonitor(params));
    return { ok: true };
  },
  async getStateMonitorsSummary({ homey, query }) {
    return homey.app.getStateMonitorsSummary(query.period);
  },
  async createStateMonitor({ homey, body }) {
    return homey.app.inAppContext(() => homey.app._createStateMonitor({ type: body.type, deviceId: body.deviceId, capability: body.capability, trueLabel: body.trueLabel, falseLabel: body.falseLabel, name: body.name, activeValues: body.activeValues, continuityMinutes: body.continuityMinutes }));
  },
  async deleteStateMonitor({ homey, params }) {
    const item = homey.app.store.data.stateMonitors[params.id];
    if (!item) throw new Error('State monitor not found.');
    await homey.app.removeStateMonitor(item);
    return { ok: true };
  },
  async resetStateMonitor({ homey, params }) {
    const item = homey.app.store.data.stateMonitors[params.id];
    if (!item) throw new Error('State monitor not found.');
    await homey.app.resetStateMonitorStats(item);
    return { ok: true };
  },
  async updateStateMonitor({ homey, params, body }) {
    const item = homey.app.store.data.stateMonitors[params.id];
    if (!item) throw new Error('State monitor not found.');
    const labels = { trueLabel: body.trueLabel, falseLabel: body.falseLabel, activeValues: body.activeValues, continuityMinutes: body.continuityMinutes };
    homey.app.store.updateStateMonitor({ ...item }, labels); // on a copy, same reason as updateMonitor
    await homey.app.inAppContext(async () => {
      if (body.name !== undefined || body.deviceId !== undefined) await homey.app.updateStateMonitorIdentity(item, body);
      homey.app.store.updateStateMonitor(item, labels);
      await homey.app.store.save();
      await homey.app._resolveStateContinuity(item); // a pause already going is judged by the new time
    });
    homey.app.log(`[${item.name}] state monitor settings updated`);
    return item;
  },
  async updateStateMonitorMessages({ homey, params, body }) {
    const item = homey.app.store.data.stateMonitors[params.id];
    if (!item) throw new Error('State monitor not found.');
    const { messageTemplateStarted, messageTemplateFinished } = body;
    homey.app.store.updateStateMonitorMessages(item, { messageTemplateStarted, messageTemplateFinished });
    await homey.app.store.save();
    return item;
  },
  async createGroup({ homey, body }) {
    const { name, type, expectedState, deviceIds = [], conjunction, messageTemplateZero, messageTemplateOne, messageTemplateMany } = body;
    if (deviceIds.length < 2) throw new Error('Select at least two devices.');
    const devices = loadedDevices(homey);
    const selected = deviceIds.map((id) => devices.find((device) => device.id === id)).filter(Boolean);
    if (selected.length < 2) throw new Error(DEVICES_GONE_MESSAGE);
    selected.forEach((device) => homey.app._assertGroupDevice({ type }, device));
    // A new group starts with ready-made sentences in the chosen language, like a new monitor; whatever was typed stays.
    const defaults = homey.app._defaultWording();
    const wording = defaults.messageWording[type]?.[String(expectedState === true || expectedState === 'true')] || {};
    const group = homey.app.store.createGroup({
      name, type, expectedState, devices: selected, conjunction: conjunction?.trim() || defaults.groupConjunction,
      messageTemplateZero: messageTemplateZero?.trim() ? messageTemplateZero : wording.zero,
      messageTemplateOne: messageTemplateOne?.trim() ? messageTemplateOne : wording.one,
      messageTemplateMany: messageTemplateMany?.trim() ? messageTemplateMany : wording.many
    });
    await homey.app.store.save();
    watchGroupInApp(homey, group.id);
    return group;
  },
  async updateGroup({ homey, params, body }) {
    const group = homey.app.store.data.groups[params.id];
    if (!group) throw new Error('Group not found.');
    const { name, type, expectedState, deviceIds, conjunction, messageTemplateZero, messageTemplateOne, messageTemplateMany } = body;
    // Validate devices against the (possibly new) type before touching the group, so a failure
    // leaves it unchanged. A type change re-checks the existing devices too when none were resent.
    if (type !== undefined && !GROUP_TYPES[type]) throw new Error('Unknown group type.');
    const candidate = { ...group, type: type !== undefined ? type : group.type };
    const devices = loadedDevices(homey);
    let selected = null;
    if (Array.isArray(deviceIds)) {
      if (deviceIds.length < 2) throw new Error('Select at least two devices.');
      selected = deviceIds.map((id) => devices.find((device) => device.id === id)).filter(Boolean);
      if (selected.length < 2) throw new Error(DEVICES_GONE_MESSAGE);
    } else if (candidate.type !== group.type) {
      selected = group.devices.map(({ id }) => devices.find((device) => device.id === id)).filter(Boolean);
    }
    if (selected) selected.forEach((device) => homey.app._assertGroupDevice(candidate, device));
    const listWord = conjunction === undefined ? undefined : conjunction.trim() || homey.app._defaultWording().groupConjunction;
    homey.app.store.updateGroup(group, { name, type, expectedState, conjunction: listWord, messageTemplateZero, messageTemplateOne, messageTemplateMany });
    // Also on a type change alone: which capability a member is read through depends on the type.
    if (Array.isArray(deviceIds)) homey.app.store.setGroupDevices(group, selected);
    else if (selected) homey.app.store.setGroupDevices(group, group.devices.map((member) => selected.find(({ id }) => id === member.id) || member));
    await homey.app.store.save();
    watchGroupInApp(homey, group.id);
    return group;
  },
  // On-demand only (not fetched automatically when the Groups tab loads) — a check reads
  // every device in the group live, and doing that for every group on every page load would
  // be slow and pointless if the user just wants to see the config, not the current status.
  async checkGroupStatus({ homey, params }) {
    const group = homey.app.store.data.groups[params.id];
    if (!group) throw new Error('Group not found.');
    return homey.app.inAppContext(() => homey.app._checkGroup(group));
  },
  // Unsticks a mismatch the poll already thinks it reported (see lib/store.js#clearGroupMismatch),
  // when a device that was checked live is mismatched but the Flow trigger never fired for it.
  async clearGroupMismatch({ homey, params }) {
    const group = homey.app.store.data.groups[params.id];
    if (!group) throw new Error('Group not found.');
    await homey.app.clearGroupMismatchFlag(group);
    return group;
  },
  // "Clean up" in Settings: reads every member now and removes the ones Homey no longer has. Reads devices,
  // so it runs in app context (a route must not call the Homey API itself).
  async cleanupGroup({ homey, params }) {
    const group = homey.app.store.data.groups[params.id];
    if (!group) throw new Error('Group not found.');
    return homey.app.inAppContext(() => homey.app.cleanupGroupMissing(group));
  },
  async deleteGroup({ homey, params }) {
    homey.app._unwatchGroup(params.id);
    homey.app.store.deleteGroup(params.id);
    await homey.app.store.save();
    return { ok: true };
  },
  async getTimezone({ homey }) {
    return homey.app.getTimezoneSettings();
  },
  async setTimezone({ homey, body }) {
    return homey.app.setTimezoneOverride(body.timeZone);
  }
};
