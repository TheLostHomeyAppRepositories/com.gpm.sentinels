'use strict';

// Range monitors: any other number a device measures (a tank level, humidity, CO2, a current) kept as history, with
// optional limits (see lib/limit-engine.js), and what changes it (see lib/linked-runs.js).
const { NORMAL, NO_READING, LimitEngine, displayState } = require('./limit-engine');

const TOO_LOW = 'TOO_LOW';
const TOO_HIGH = 'TOO_HIGH';
const RANGE_NAMES = {
  value: 'value', min: 'minValue', max: 'maxValue', sum: 'valueSeconds', low: TOO_LOW, high: TOO_HIGH, bucketMs: 10 * 60 * 1000 // a tank fills in under an hour
};
// Power, voltage, temperature and battery have their own monitors.
const isRangeCapability = (id) => /^measure_/.test(String(id)) && !/^measure_(power|voltage|temperature|battery)(\.|$)/.test(id);

class RangeEngine extends LimitEngine {
  constructor() { super(RANGE_NAMES); }
}

module.exports = { NORMAL, TOO_LOW, TOO_HIGH, NO_READING, RANGE_NAMES, RangeEngine, isRangeCapability, displayState };
