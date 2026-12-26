'use strict';

// The two kinds of monitor on the limit engine, Temperature and Range, side by side: everything in which they differ. The code
// they share is written once, against such a description: lib/store/limits.js (settings) and lib/app/limits.js (runtime).
//   collection   where they live in the store
//   names        their field and state names (see lib/limit-engine.js)
//   templates    message field: its key in the default wording (`wording` in locales/); `high` and `low` are the two alert ones
//   engine, cards   the app properties holding the engine and the trigger cards
//   accepts      whether such a monitor can follow a capability
//   unit, show   the unit of a monitor, and a value as the log shows it
const { TEMPERATURE_NAMES } = require('./temperature-engine');
const { RANGE_NAMES, isRangeCapability } = require('./range-engine');
const { formatFixed, formatReading } = require('./message-template');

const COMMON_TEMPLATES = { messageTemplateNormalized: 'normalized', messageTemplateSilent: 'silent', messageTemplateNoEffect: 'noEffect' };

const TEMPERATURE = {
  label: 'temperature', collection: 'temperatureMonitors', names: TEMPERATURE_NAMES,
  engine: 'temperatureEngine', cards: 'temperatureCards', wording: 'temperatureMessageDefaults',
  templates: { messageTemplateTooWarm: 'tooWarm', messageTemplateTooCold: 'tooCold', ...COMMON_TEMPLATES }, high: 'messageTemplateTooWarm', low: 'messageTemplateTooCold',
  highText: 'too warm', lowText: 'too cold', normalText: 'temperature back to normal',
  minToken: 'min_temperature', maxToken: 'max_temperature', unitToken: false,
  accepts: (id) => String(id).startsWith('measure_temperature'),
  unsuitable: 'Select a device with a temperature capability.',
  unit: () => '°C', show: (value) => `${value} °C`, showSpan: (min, max) => `${formatFixed(min, 1)} to ${formatFixed(max, 1)} °C`
};

const RANGE = {
  label: 'range', collection: 'rangeMonitors', names: RANGE_NAMES,
  engine: 'rangeEngine', cards: 'rangeCards', wording: 'rangeMessageDefaults',
  templates: { messageTemplateTooHigh: 'tooHigh', messageTemplateTooLow: 'tooLow', ...COMMON_TEMPLATES }, high: 'messageTemplateTooHigh', low: 'messageTemplateTooLow',
  highText: 'too high', lowText: 'too low', normalText: 'back in range',
  minToken: 'min_value', maxToken: 'max_value', unitToken: true,
  accepts: isRangeCapability,
  unsuitable: 'Select a device and one of its measurements.',
  unit: (monitor) => monitor.unit, show: formatReading, showSpan: (min, max, unit) => `${formatReading(min, unit)} to ${formatReading(max, unit)}`
};

module.exports = { TEMPERATURE, RANGE };
