'use strict';

// When the sensor reported the value Homey holds. A steady temperature is not always sent again, so a sensor Homey has
// heard from since (a battery report, a check-in) still vouches for its last value.
function reportedAt(device, capability, now) {
  const times = [device?.capabilitiesObj?.[capability]?.lastUpdated, device?.lastSeenAt]
    .map((value) => (value ? new Date(value).getTime() : NaN)).filter((time) => Number.isFinite(time) && time <= now);
  return times.length ? Math.max(...times) : null;
}

module.exports = { reportedAt };
