/* global t, openModal, closeModal, fieldValue, bindTokenInserter, byName */

// The Add, Edit and Messages forms of the three kinds of monitor.
function setupMonitorForms(page) {
  var Homey = page.Homey, api = page.api, showError = page.showError, refreshMessagePreviews = page.refreshMessagePreviews, activityPreviewData = page.activityPreviewData, statePreviewData = page.statePreviewData, voltagePreviewData = page.voltagePreviewData, temperaturePreviewData = page.temperaturePreviewData, rangePreviewData = page.rangePreviewData, setupModalForm = page.setupModalForm, renderMonitors = page.renderMonitors, renderStateMonitors = page.renderStateMonitors, renderVoltageMonitors = page.renderVoltageMonitors, renderTemperatureMonitors = page.renderTemperatureMonitors, renderRangeMonitors = page.renderRangeMonitors, findDevice = page.findDevice, populateCompatibleDeviceSelect = page.populateCompatibleDeviceSelect, setupDeviceCapabilityPicker = page.setupDeviceCapabilityPicker;

  var voltageEditForm = setupModalForm({
    wrapperId: 'voltage-edit-form-wrapper', formId: 'voltage-edit-form', cancelId: 'voltage-edit-cancel-btn',
    listPath: '/voltage-monitors', render: renderVoltageMonitors,
    putPath: function (id) { return '/voltage-monitors/' + id; },
    payload: function () {
      return {
        name: fieldValue('voltage-edit-name'), deviceId: fieldValue('voltage-edit-device'),
        minVoltage: fieldValue('voltage-edit-min'), maxVoltage: fieldValue('voltage-edit-max'),
        stabilizationMinutes: fieldValue('voltage-edit-stabilization')
      };
    }
  });
  function openVoltageEditForm(monitor) {
    document.getElementById('voltage-edit-form-name').textContent = monitor.name;
    document.getElementById('voltage-edit-name').value = monitor.name;
    populateCompatibleDeviceSelect(document.getElementById('voltage-edit-device'), monitor.capability, monitor.deviceId, monitor.deviceName);
    document.getElementById('voltage-edit-min').value = monitor.configuredMinVoltage;
    document.getElementById('voltage-edit-max').value = monitor.configuredMaxVoltage;
    document.getElementById('voltage-edit-stabilization').value = monitor.stabilizationMinutes;
    voltageEditForm.open(monitor.id);
  }

  bindTokenInserter('.voltage-token-btn', '.voltage-token-target', document.getElementById('messageTemplateNormalized'));
  var voltageMessageForm = setupModalForm({
    wrapperId: 'voltage-message-form-wrapper', formId: 'voltage-message-form', cancelId: 'voltage-message-cancel-btn',
    listPath: '/voltage-monitors', render: renderVoltageMonitors,
    putPath: function (id) { return '/voltage-monitors/' + id + '/messages'; },
    payload: function () {
      return {
        messageTemplateUndervoltage: fieldValue('messageTemplateUndervoltage'),
        messageTemplateOvervoltage: fieldValue('messageTemplateOvervoltage'),
        messageTemplateNormalized: fieldValue('messageTemplateNormalized')
      };
    }
  });
  function openVoltageMessageForm(monitor) {
    document.getElementById('voltage-message-form-name').textContent = monitor.name;
    voltagePreviewData.device = monitor.name;
    voltagePreviewData.monitor = monitor.name;
    document.getElementById('messageTemplateUndervoltage').value = monitor.messageTemplateUndervoltage || '';
    document.getElementById('messageTemplateOvervoltage').value = monitor.messageTemplateOvervoltage || '';
    document.getElementById('messageTemplateNormalized').value = monitor.messageTemplateNormalized || '';
    refreshMessagePreviews();
    voltageMessageForm.open(monitor.id);
  }

  var temperatureEditForm = setupModalForm({
    wrapperId: 'temperature-edit-form-wrapper', formId: 'temperature-edit-form', cancelId: 'temperature-edit-cancel-btn',
    listPath: '/temperature-monitors', render: renderTemperatureMonitors,
    putPath: function (id) { return '/temperature-monitors/' + id; },
    payload: function () { return temperatureFields('temperature-edit'); }
  });
  function temperatureFields(prefix) {
    return {
      name: fieldValue(prefix + '-name'), deviceId: fieldValue(prefix + '-device'), minTemperature: fieldValue(prefix + '-min'), maxTemperature: fieldValue(prefix + '-max'),
      delayMinutes: fieldValue(prefix + '-delay'), staleMinutes: fieldValue(prefix + '-stale'), linkedMonitorId: fieldValue(prefix + '-linked')
    };
  }
  function openTemperatureEditForm(monitor) {
    var set = function (field, value) { document.getElementById('temperature-edit-' + field).value = value === null ? '' : value; };
    document.getElementById('temperature-edit-form-name').textContent = monitor.name;
    populateCompatibleDeviceSelect(document.getElementById('temperature-edit-device'), monitor.capability, monitor.deviceId, monitor.deviceName);
    set('name', monitor.name);
    set('min', monitor.configuredMinTemperature);
    set('max', monitor.configuredMaxTemperature);
    set('delay', monitor.delayMinutes);
    set('stale', monitor.staleMinutes);
    loadCauses('temperature-edit', monitor.linkedMonitorId, monitor.linkedName).then(function () { temperatureEditForm.open(monitor.id); }).catch(showError);
  }

  var TEMPERATURE_TEMPLATES = ['messageTemplateTooWarm', 'messageTemplateTooCold', 'messageTemplateNormalized', 'messageTemplateSilent', 'messageTemplateNoEffect'];
  bindTokenInserter('.temperature-token-btn', '.temperature-token-target', document.getElementById('temperature-messageTemplateTooWarm'));
  var temperatureMessageForm = setupModalForm({
    wrapperId: 'temperature-message-form-wrapper', formId: 'temperature-message-form', cancelId: 'temperature-message-cancel-btn',
    listPath: '/temperature-monitors', render: renderTemperatureMonitors,
    putPath: function (id) { return '/temperature-monitors/' + id + '/messages'; },
    payload: function () {
      var body = {};
      TEMPERATURE_TEMPLATES.forEach(function (name) { body[name] = fieldValue('temperature-' + name); });
      return body;
    }
  });
  function openTemperatureMessageForm(monitor) {
    document.getElementById('temperature-message-form-name').textContent = monitor.name;
    temperaturePreviewData.device = monitor.deviceName;
    temperaturePreviewData.monitor = monitor.name;
    TEMPERATURE_TEMPLATES.forEach(function (name) { document.getElementById('temperature-' + name).value = monitor[name] || ''; });
    refreshMessagePreviews();
    temperatureMessageForm.open(monitor.id);
  }

  // "What changes this value?": the Activity and State monitors, then the devices that turn on and off, those in the sensor's
  // own zone first. The monitors are asked when a form opens, so a new one is there.
  var causeMonitors = [];
  function fillCauses(prefix, selected, selectedName) {
    var select = document.getElementById(prefix + '-linked');
    var sensor = findDevice(fieldValue(prefix + '-device'));
    var zone = sensor && sensor.zoneName;
    var switches = page.allDevices.filter(function (device) { return device.capabilities.indexOf('onoff') !== -1 && !(sensor && device.id === sensor.id); }).sort(byName);
    var asOption = function (device) { return { id: 'device:' + device.id, name: device.name + (device.zoneName ? ' (' + device.zoneName + ')' : '') }; };
    var near = function (device) { return Boolean(zone) && device.zoneName === zone; };
    select.innerHTML = '';
    var add = function (parent, item) {
      var option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.name;
      parent.appendChild(option);
    };
    add(select, { id: '', name: t('Nothing chosen') });
    [
      [t('Devices in the same zone'), switches.filter(near).map(asOption)],
      [t('Monitors'), causeMonitors],
      [t('Other devices'), switches.filter(function (device) { return !near(device); }).map(asOption)]
    ].forEach(function (group) {
      if (!group[1].length) return;
      var box = document.createElement('optgroup');
      box.label = group[0];
      group[1].forEach(function (item) { add(box, item); });
      select.appendChild(box);
    });
    select.value = selected || '';
    if (selected && select.value !== selected) {
      add(select, { id: selected, name: t('{name} (not available)', { name: selectedName || t('Current device') }) });
      select.value = selected;
    }
  }
  function loadCauses(prefix, selected, selectedName) {
    return Promise.all([api('GET', '/monitors?period=day'), api('GET', '/state-monitors?period=day')]).then(function (lists) {
      causeMonitors = lists[0].concat(lists[1]).sort(byName);
      fillCauses(prefix, selected, selectedName);
    });
  }
  // The Add form: another sensor can be in another zone, which changes the order of the list.
  function setupCauses(prefix, buttonId) {
    document.getElementById(buttonId).addEventListener('click', function () { loadCauses(prefix, '').catch(showError); });
    ['family', 'zone', 'search', 'device'].forEach(function (field) {
      document.getElementById(prefix + '-' + field).addEventListener(field === 'search' ? 'input' : 'change', function () { fillCauses(prefix, fieldValue(prefix + '-linked')); });
    });
  }

  var rangeEditForm = setupModalForm({
    wrapperId: 'range-edit-form-wrapper', formId: 'range-edit-form', cancelId: 'range-edit-cancel-btn',
    listPath: '/range-monitors', render: renderRangeMonitors,
    putPath: function (id) { return '/range-monitors/' + id; },
    payload: function () { return rangeFields('range-edit'); }
  });
  function rangeFields(prefix) {
    return {
      name: fieldValue(prefix + '-name'), deviceId: fieldValue(prefix + '-device'), minValue: fieldValue(prefix + '-min'), maxValue: fieldValue(prefix + '-max'),
      delayMinutes: fieldValue(prefix + '-delay'), staleMinutes: fieldValue(prefix + '-stale'), linkedMonitorId: fieldValue(prefix + '-linked')
    };
  }
  function openRangeEditForm(monitor) {
    var set = function (field, value) { document.getElementById('range-edit-' + field).value = value === null ? '' : value; };
    document.getElementById('range-edit-form-name').textContent = monitor.name;
    populateCompatibleDeviceSelect(document.getElementById('range-edit-device'), monitor.capability, monitor.deviceId, monitor.deviceName);
    set('name', monitor.name);
    set('min', monitor.configuredMinValue);
    set('max', monitor.configuredMaxValue);
    set('delay', monitor.delayMinutes);
    set('stale', monitor.staleMinutes);
    loadCauses('range-edit', monitor.linkedMonitorId, monitor.linkedName).then(function () { rangeEditForm.open(monitor.id); }).catch(showError);
  }

  var RANGE_TEMPLATES = ['messageTemplateTooHigh', 'messageTemplateTooLow', 'messageTemplateNormalized', 'messageTemplateSilent', 'messageTemplateNoEffect'];
  bindTokenInserter('.range-token-btn', '.range-token-target', document.getElementById('range-messageTemplateTooHigh'));
  var rangeMessageForm = setupModalForm({
    wrapperId: 'range-message-form-wrapper', formId: 'range-message-form', cancelId: 'range-message-cancel-btn',
    listPath: '/range-monitors', render: renderRangeMonitors,
    putPath: function (id) { return '/range-monitors/' + id + '/messages'; },
    payload: function () {
      var body = {};
      RANGE_TEMPLATES.forEach(function (name) { body[name] = fieldValue('range-' + name); });
      return body;
    }
  });
  function openRangeMessageForm(monitor) {
    document.getElementById('range-message-form-name').textContent = monitor.name;
    rangePreviewData.device = monitor.deviceName;
    rangePreviewData.monitor = monitor.name;
    RANGE_TEMPLATES.forEach(function (name) { document.getElementById('range-' + name).value = monitor[name] || ''; });
    refreshMessagePreviews();
    rangeMessageForm.open(monitor.id);
  }

  bindTokenInserter('.activity-token-btn', '.activity-token-target', document.getElementById('activity-messageTemplateFinished'));
  var activityEditForm = setupModalForm({
    wrapperId: 'activity-edit-form-wrapper', formId: 'activity-edit-form', cancelId: 'activity-edit-cancel-btn',
    listPath: '/monitors', render: renderMonitors,
    putPath: function (id) { return '/monitors/' + id; },
    payload: function () {
      return {
        name: fieldValue('activity-edit-name'), deviceId: fieldValue('activity-edit-device'),
        threshold: fieldValue('activity-edit-threshold'), continuityMinutes: fieldValue('activity-edit-continuity'),
        minConfirmationSeconds: fieldValue('activity-edit-confirmation')
      };
    }
  });
  function openActivityEditForm(monitor) {
    document.getElementById('activity-edit-form-name').textContent = monitor.name;
    document.getElementById('activity-edit-name').value = monitor.name;
    populateCompatibleDeviceSelect(document.getElementById('activity-edit-device'), monitor.capability, monitor.deviceId, monitor.deviceName);
    document.getElementById('activity-edit-threshold').value = monitor.threshold;
    document.getElementById('activity-edit-continuity').value = monitor.continuityMinutes || 0;
    document.getElementById('activity-edit-confirmation').value = monitor.minConfirmationSeconds || 0;
    activityEditForm.open(monitor.id);
  }

  var activityMessageForm = setupModalForm({
    wrapperId: 'activity-message-form-wrapper', formId: 'activity-message-form', cancelId: 'activity-message-cancel-btn',
    listPath: '/monitors', render: renderMonitors,
    putPath: function (id) { return '/monitors/' + id + '/messages'; },
    payload: function () {
      return { messageTemplateStarted: fieldValue('activity-messageTemplateStarted'), messageTemplateFinished: fieldValue('activity-messageTemplateFinished') };
    }
  });
  function openActivityMessageForm(monitor) {
    document.getElementById('activity-message-form-name').textContent = monitor.name;
    activityPreviewData.device = monitor.name;
    activityPreviewData.monitor = monitor.name;
    document.getElementById('activity-messageTemplateStarted').value = monitor.messageTemplateStarted || '';
    document.getElementById('activity-messageTemplateFinished').value = monitor.messageTemplateFinished || '';
    refreshMessagePreviews();
    activityMessageForm.open(monitor.id);
  }

  bindTokenInserter('.state-token-btn', '.state-token-target', document.getElementById('state-messageTemplateFinished'));
  var stateEditForm = setupModalForm({
    wrapperId: 'state-edit-form-wrapper', formId: 'state-edit-form', cancelId: 'state-edit-cancel-btn',
    listPath: '/state-monitors', render: renderStateMonitors,
    putPath: function (id) { return '/state-monitors/' + id; },
    payload: function () {
      return {
        name: fieldValue('state-edit-name'), deviceId: fieldValue('state-edit-device'),
        trueLabel: fieldValue('state-edit-true-label'), falseLabel: fieldValue('state-edit-false-label'),
        activeValues: fieldValue('state-edit-active-values'), continuityMinutes: fieldValue('state-edit-continuity')
      };
    }
  });
  function openStateEditForm(monitor) {
    document.getElementById('state-edit-form-name').textContent = monitor.name;
    document.getElementById('state-edit-name').value = monitor.name;
    populateCompatibleDeviceSelect(document.getElementById('state-edit-device'), monitor.capability, monitor.deviceId, monitor.deviceName);
    document.getElementById('state-edit-true-label').value = monitor.trueLabel || '';
    document.getElementById('state-edit-false-label').value = monitor.falseLabel || '';
    document.getElementById('state-edit-continuity').value = monitor.continuityMinutes || 0;
    var isMultiValue = Array.isArray(monitor.activeValues) && monitor.activeValues.length > 0;
    document.getElementById('state-edit-active-values').value = isMultiValue ? monitor.activeValues.join(', ') : '';
    document.getElementById('state-edit-active-values-wrap').classList.toggle('hidden', !isMultiValue);
    document.getElementById('state-edit-active-values-hint').classList.toggle('hidden', !isMultiValue);
    stateEditForm.open(monitor.id);
  }

  var stateMessageForm = setupModalForm({
    wrapperId: 'state-message-form-wrapper', formId: 'state-message-form', cancelId: 'state-message-cancel-btn',
    listPath: '/state-monitors', render: renderStateMonitors,
    putPath: function (id) { return '/state-monitors/' + id + '/messages'; },
    payload: function () {
      return { messageTemplateStarted: fieldValue('state-messageTemplateStarted'), messageTemplateFinished: fieldValue('state-messageTemplateFinished') };
    }
  });
  function openStateMessageForm(monitor) {
    document.getElementById('state-message-form-name').textContent = monitor.name;
    statePreviewData.device = monitor.name;
    statePreviewData.monitor = monitor.name;
    document.getElementById('state-messageTemplateStarted').value = monitor.messageTemplateStarted || '';
    document.getElementById('state-messageTemplateFinished').value = monitor.messageTemplateFinished || '';
    refreshMessagePreviews();
    stateMessageForm.open(monitor.id);
  }

  // "Add monitor": the button opens a form whose pickers are filled from the loaded device list, Save POSTs the fields and
  // the list is fetched again. `picker` is the form's Capability / Zone / Device picker.
  function setupAddForm(spec) {
    var wrapper = document.getElementById(spec.wrapperId);
    var form = document.getElementById(spec.formId);
    document.getElementById(spec.buttonId).addEventListener('click', function () {
      if (!requireDevices()) return;
      form.reset();
      spec.picker.refresh();
      openModal(wrapper);
    });
    document.getElementById(spec.cancelId).addEventListener('click', function () { closeModal(wrapper); });
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      api('POST', spec.path, spec.payload()).then(function () {
        closeModal(wrapper);
        return api('GET', spec.path + '?period=' + page.monitorPeriod);
      }).then(spec.render).catch(showError);
    });
  }

  setupAddForm({
    buttonId: 'add-activity-monitor-btn', wrapperId: 'activity-add-form-wrapper', formId: 'activity-add-form', cancelId: 'activity-add-cancel-btn',
    picker: setupDeviceCapabilityPicker('activity-add', 'activity', { preselectCapability: 'measure_power' }),
    path: '/monitors', render: renderMonitors,
    payload: function () {
      return {
        deviceId: fieldValue('activity-add-device'), capability: fieldValue('activity-add-capability'),
        name: fieldValue('activity-add-name'), threshold: fieldValue('activity-add-threshold')
      };
    }
  });

  setupAddForm({
    buttonId: 'add-voltage-monitor-btn', wrapperId: 'voltage-add-form-wrapper', formId: 'voltage-add-form', cancelId: 'voltage-add-cancel-btn',
    picker: setupDeviceCapabilityPicker('voltage-add', 'voltage'),
    path: '/voltage-monitors', render: renderVoltageMonitors,
    payload: function () {
      return {
        deviceId: fieldValue('voltage-add-device'), capability: fieldValue('voltage-add-capability'), name: fieldValue('voltage-add-name'),
        minVoltage: fieldValue('voltage-add-min'), maxVoltage: fieldValue('voltage-add-max'), stabilizationMinutes: fieldValue('voltage-add-stabilization')
      };
    }
  });

  setupAddForm({
    buttonId: 'add-temperature-monitor-btn', wrapperId: 'temperature-add-form-wrapper', formId: 'temperature-add-form', cancelId: 'temperature-add-cancel-btn',
    picker: setupDeviceCapabilityPicker('temperature-add', 'temperature'),
    path: '/temperature-monitors', render: renderTemperatureMonitors,
    payload: function () {
      var body = temperatureFields('temperature-add');
      body.capability = fieldValue('temperature-add-capability');
      return body;
    }
  });

  setupAddForm({
    buttonId: 'add-range-monitor-btn', wrapperId: 'range-add-form-wrapper', formId: 'range-add-form', cancelId: 'range-add-cancel-btn',
    picker: setupDeviceCapabilityPicker('range-add', 'range'),
    path: '/range-monitors', render: renderRangeMonitors,
    payload: function () {
      var body = rangeFields('range-add');
      body.capability = fieldValue('range-add-capability');
      return body;
    }
  });
  setupCauses('temperature-add', 'add-temperature-monitor-btn');
  setupCauses('range-add', 'add-range-monitor-btn');

  // The type of sensor gives the two labels and the messages their words. The likely one is chosen from the capability;
  // "My own words" shows the label boxes.
  function refreshStateLabels() {
    document.getElementById('state-add-labels').classList.toggle('hidden', fieldValue('state-add-type') !== '');
  }
  function suggestStateType() {
    var family = fieldValue('state-add-capability').split('.')[0];
    document.getElementById('state-add-type').value = { alarm_contact: 'open', alarm_open: 'open', alarm_opendoor: 'open', onoff: 'onoff', alarm_rain: 'rain' }[family] || '';
    refreshStateLabels();
  }
  document.getElementById('state-add-type').addEventListener('change', refreshStateLabels);

  // A multi-state capability needs to be told which value(s) count as active; a plain on/off one does not.
  function refreshStateActiveValuesVisibility() {
    var device = findDevice(fieldValue('state-add-device'));
    var capability = fieldValue('state-add-capability');
    var type = device && device.capabilitiesObj && device.capabilitiesObj[capability] && device.capabilitiesObj[capability].type;
    var needsActiveValues = type === 'enum' || type === 'string';
    document.getElementById('state-add-active-values-wrap').classList.toggle('hidden', !needsActiveValues);
    document.getElementById('state-add-active-values-hint').classList.toggle('hidden', !needsActiveValues);
  }
  var statePicker = setupDeviceCapabilityPicker('state-add', 'state', {
    onChange: function () { refreshStateActiveValuesVisibility(); suggestStateType(); },
    showAll: function () { return document.getElementById('state-add-show-all').checked; }
  });
  document.getElementById('state-add-show-all').addEventListener('change', function () { statePicker.refresh(); });
  setupAddForm({
    buttonId: 'add-state-monitor-btn', wrapperId: 'state-add-form-wrapper', formId: 'state-add-form', cancelId: 'state-add-cancel-btn',
    picker: statePicker, path: '/state-monitors', render: renderStateMonitors,
    payload: function () {
      return {
        deviceId: fieldValue('state-add-device'), capability: fieldValue('state-add-capability'),
        type: fieldValue('state-add-type'), trueLabel: fieldValue('state-add-true-label'), falseLabel: fieldValue('state-add-false-label'),
        name: fieldValue('state-add-name'), activeValues: fieldValue('state-add-active-values'),
        continuityMinutes: fieldValue('state-add-continuity')
      };
    }
  });

  // The Add forms pick from the device list, which the app reads on demand.
  function requireDevices() {
    if (page.allDevices.length) return true;
    Homey.alert(t('The device list is still loading. Try again in a few seconds.'));
    return false;
  }

  page.openActivityEditForm = openActivityEditForm;
  page.openActivityMessageForm = openActivityMessageForm;
  page.openStateEditForm = openStateEditForm;
  page.openStateMessageForm = openStateMessageForm;
  page.openTemperatureEditForm = openTemperatureEditForm;
  page.openTemperatureMessageForm = openTemperatureMessageForm;
  page.openRangeEditForm = openRangeEditForm;
  page.openRangeMessageForm = openRangeMessageForm;
  page.openVoltageEditForm = openVoltageEditForm;
  page.openVoltageMessageForm = openVoltageMessageForm;
}
