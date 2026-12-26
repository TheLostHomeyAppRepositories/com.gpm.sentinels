'use strict';

// The link of a Temperature or Range monitor to what changes its value: `linkedMonitorId` is the id of an Activity or State
// monitor, or "device:<id>" for a device that turns on and off. One field for both kinds, so there is only ever one cause.
const DEVICE_LINK = 'device:';

// Blank is none. Unchanged is not checked again: the monitor it follows may have been deleted since.
function linkedIdOf(store, id, current = null) {
  if (id === undefined || id === current) return current;
  if (!id) return null;
  if (!String(id).startsWith(DEVICE_LINK) && !store.data.monitors[id] && !store.data.stateMonitors[id]) throw new Error('Select an existing activity or state monitor.');
  return id;
}

// Runs noted for another cause do not count for the new one.
function applyLink(monitor, linked, name) {
  if (linked !== (monitor.linkedMonitorId ?? null)) { monitor.runs = []; monitor.linkedDeviceName = null; }
  monitor.linkedMonitorId = linked;
  if (linked && name) monitor.linkedDeviceName = name;
}

module.exports = { DEVICE_LINK, linkedIdOf, applyLink };
