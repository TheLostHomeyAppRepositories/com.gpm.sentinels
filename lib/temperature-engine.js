'use strict';

// Temperature monitors: a fridge, a freezer or a room against a minimum and/or a maximum (see lib/limit-engine.js).
const { NORMAL, NO_READING, LimitEngine, displayState } = require('./limit-engine');

const TOO_COLD = 'TOO_COLD';
const TOO_WARM = 'TOO_WARM';
const TEMPERATURE_NAMES = {
  value: 'temperature', min: 'minTemperature', max: 'maxTemperature', sum: 'temperatureSeconds', low: TOO_COLD, high: TOO_WARM, bucketMs: 30 * 60 * 1000
};

class TemperatureEngine extends LimitEngine {
  constructor() { super(TEMPERATURE_NAMES); }
}

module.exports = { NORMAL, TOO_COLD, TOO_WARM, NO_READING, TEMPERATURE_NAMES, TemperatureEngine, displayState };
