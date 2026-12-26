/* global t, openModal, closeModal, formatEnergy, formatReading, escapeHtml, renderSparkline, actionLink, fieldValue, byName */

// Zone monitors: the list, and one form that adds and edits them.
function setupZoneMonitors(page) {
  var api = page.api, showError = page.showError;
  var byId = function (id) { return document.getElementById(id); };
  var wrapper = byId('zone-form-wrapper');
  var editing = null; // the monitor being edited, or null for a new one
  var ticked = {};    // the chosen items by id ("<device id>|<capability>"), with their name; kept while the zone is changed

  // Energy meters, and everything a device measures except power, voltage and battery (their own monitors follow those).
  function measurements(device) {
    return device.capabilities.filter(function (cap) { return /^meter_power(\.|$)/.test(cap) || (/^measure_/.test(cap) && !/^measure_(power|voltage|battery)(\.|$)/.test(cap)); });
  }
  function itemsOf(device) {
    return measurements(device).map(function (cap) {
      var title = (device.capabilitiesObj && device.capabilitiesObj[cap] && device.capabilitiesObj[cap].title) || cap;
      return { id: device.id + '|' + cap, zone: device.zoneName, energy: cap.indexOf('meter_power') === 0, name: device.name + ' · ' + title };
    });
  }

  function fillZones(selected) {
    var select = byId('zone-form-zone');
    var zones = {};
    page.allDevices.forEach(function (device) { if (device.zoneName && measurements(device).length) zones[device.zoneName] = true; });
    if (selected) zones[selected] = true;
    select.innerHTML = '';
    Object.keys(zones).sort(function (a, b) { return a.localeCompare(b); }).forEach(function (zone) {
      var option = document.createElement('option');
      option.value = zone;
      option.textContent = zone;
      select.appendChild(option);
    });
    if (selected) select.value = selected;
  }

  function itemRow(item) {
    var label = document.createElement('label');
    label.className = 'checkbox-row';
    var input = document.createElement('input');
    input.type = 'checkbox';
    input.value = item.id;
    input.checked = Boolean(ticked[item.id]);
    input.addEventListener('change', function () {
      if (input.checked) ticked[item.id] = item.name;
      else delete ticked[item.id];
    });
    var text = document.createElement('span');
    text.textContent = item.name;
    label.appendChild(input);
    label.appendChild(text);
    return label;
  }

  // The items of the zone, and the ones already ticked elsewhere: a device that moved, or is gone, stays in view.
  function drawItems() {
    var zone = fieldValue('zone-form-zone');
    var known = {};
    var items = [];
    page.allDevices.forEach(function (device) {
      itemsOf(device).forEach(function (item) {
        known[item.id] = true;
        if (item.zone !== zone && !ticked[item.id]) return;
        if (item.zone !== zone && item.zone) item.name += ' (' + item.zone + ')';
        items.push(item);
      });
    });
    Object.keys(ticked).filter(function (id) { return !known[id]; }).forEach(function (id) {
      items.push({ id: id, energy: id.indexOf('|meter_power') !== -1, name: t('{name} (not available)', { name: ticked[id] }) });
    });
    [['zone-form-energy', true], ['zone-form-readings', false]].forEach(function (part) {
      var box = byId(part[0]);
      var own = items.filter(function (item) { return item.energy === part[1]; }).sort(byName);
      box.innerHTML = '';
      own.forEach(function (item) { box.appendChild(itemRow(item)); });
      byId(part[0] + '-wrap').classList.toggle('hidden', !own.length);
    });
  }

  function open(monitor) {
    editing = monitor;
    ticked = {};
    (monitor ? monitor.items : []).forEach(function (item) { ticked[item.id] = item.name; });
    byId('zone-form-title').textContent = monitor ? t('Edit zone monitor') : t('New zone monitor');
    byId('zone-form-name').value = monitor ? monitor.name : '';
    byId('zone-form-limit').value = monitor && monitor.energyLimit !== null ? monitor.energyLimit : '';
    fillZones(monitor ? monitor.zoneName : null);
    drawItems();
    openModal(wrapper);
  }

  function reload() { return api('GET', '/zone-monitors?period=' + page.monitorPeriod).then(renderZoneMonitors); }

  byId('add-zone-monitor-btn').addEventListener('click', function () { open(null); });
  byId('zone-form-cancel-btn').addEventListener('click', function () { closeModal(wrapper); });
  byId('zone-form-zone').addEventListener('change', drawItems);
  byId('zone-form').addEventListener('submit', function (event) {
    event.preventDefault();
    if (wrapper.classList.contains('hidden')) return;
    var body = { name: fieldValue('zone-form-name'), items: Object.keys(ticked), energyLimit: fieldValue('zone-form-limit') };
    if (!body.items.length) { showError(new Error(t('Choose at least one item.'))); return; }
    if (!editing) body.zoneName = fieldValue('zone-form-zone');
    api(editing ? 'PUT' : 'POST', editing ? '/zone-monitors/' + editing.id : '/zone-monitors', body)
      .then(function () { closeModal(wrapper); return reload(); }).catch(showError);
  });

  function renderZoneMonitors(monitors) {
    page.renderEntityList({
      containerId: 'zone-monitors-body', items: monitors, empty: t('No zone monitors yet. Click "Add zone monitor" to add up the energy of a room and see its readings together.'),
      path: '/zone-monitors', render: renderZoneMonitors, deleteWhat: 'Delete zone monitor "{name}"?',
      describe: function (monitor) {
        var metaBits = [];
        if (monitor.meters) {
          metaBits.push('<strong>' + t('{energy} measured', { energy: formatEnergy(monitor.energy) }) + '</strong>');
          monitor.energyItems.filter(function (item) { return item.energy > 0; }).forEach(function (item) { metaBits.push(escapeHtml(item.name) + ' ' + formatEnergy(item.energy)); });
        }
        if (monitor.energyLimit !== null) metaBits.push(t('limit {limit} a day', { limit: monitor.energyLimit + ' kWh' }));
        monitor.readings.forEach(function (reading) {
          metaBits.push(escapeHtml(reading.name) + ' ' + (reading.old ? t('no reading') : escapeHtml(formatReading(reading.value, reading.unit))));
        });
        var missing = monitor.energyItems.concat(monitor.readings).some(function (item) { return item.missing; });
        return { nameHtml: escapeHtml(monitor.name) + (missing ? ' <span class="badge badge-danger">' + t('Device missing') + '</span>' : ''), metaBits: metaBits, sparkline: monitor.meters ? renderSparkline(monitor.dailyBreakdown) : '' };
      },
      actions: function (monitor) { return [actionLink(t('Edit'), function () { open(monitor); })]; }
    });
  }
  page.renderZoneMonitors = renderZoneMonitors;
}
