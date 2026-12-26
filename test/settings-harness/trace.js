// Runs the same scripted clicks as a user would and returns everything observable. Executed in the page.
window.runTrace = async () => {
  const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const link = (container, label) => [...$(container).querySelectorAll('button')].find((b) => b.textContent === label);
  const hidden = (id) => $(id).classList.contains('hidden');
  const trace = [];
  const rec = (name, data) => trace.push({ name, data });
  const mark = () => window.__log.length;
  const since = (m) => window.__log.slice(m);
  const submit = (formId) => $(formId).dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const fields = (ids) => Object.fromEntries(ids.map((id) => [id, $(id).value]));
  await wait(400);
  rec('initial', { calls: window.__log.map((x) => x.call || x.alert || x.confirm).filter(Boolean).length, rows: ['monitors-body', 'state-monitors-body', 'voltage-monitors-body', 'temperature-monitors-body', 'range-monitors-body'].map((id) => $(id).querySelectorAll('.entity-row').length) });

  // What each list actually shows: the HTML of every row (names, badges, meta line, sparkline, actions)
  const lists = ['monitors-body', 'state-monitors-body', 'voltage-monitors-body', 'temperature-monitors-body', 'range-monitors-body'];
  rec('rendered lists | day', lists.map((id) => $(id).innerHTML));
  click(document.querySelector('.period-btn[data-period="week"]')); await wait(120);
  rec('rendered lists | week', lists.map((id) => $(id).innerHTML));
  click(document.querySelector('.period-btn[data-period="day"]')); await wait(120);

  // The Availability tab: scan tiles, the device list in its sections (watched, other, ignored, no longer in Homey), the
  // badges and each row's actions, then a name filter and a tapped scan tile
  const avail = () => ({ tiles: $('availability-scan-tiles').innerHTML, stamp: $('availability-scan-stamp').textContent.replace(/last scan .*? \. Silent/, 'last scan X. Silent'), body: $('availability-body').innerHTML, apps: $('availability-apps-body') ? $('availability-apps-body').innerHTML : null, cleanupHidden: $('availability-cleanup-btn').classList.contains('hidden') });
  rec('availability | list', avail());
  const filterBox = $('availability-filter'); filterBox.value = 'plug'; filterBox.dispatchEvent(new Event('input', { bubbles: true })); await wait();
  rec('availability | filtered by name', avail().body);
  filterBox.value = ''; filterBox.dispatchEvent(new Event('input', { bubbles: true })); await wait();
  const staleTile = [...document.querySelectorAll('#availability-scan-tiles .tile')][0]; click(staleTile); await wait();
  rec('availability | stale tile tapped', avail().body);
  click([...document.querySelectorAll('#availability-scan-tiles .tile')][0]); await wait();
  let am = mark(); click(link('availability-body', 'Remove watchdog')); await wait(120);
  rec('availability | remove watchdog', since(am));
  am = mark(); click([...$('availability-body').querySelectorAll('button')].find((b) => b.textContent === 'Ignore app')); await wait(120);
  rec('availability | ignore app', since(am));

  const forms = [
    { name: 'activity edit', body: 'monitors-body', open: 'Edit', wrapper: 'activity-edit-form-wrapper', form: 'activity-edit-form', cancel: 'activity-edit-cancel-btn', ids: ['activity-edit-name', 'activity-edit-device', 'activity-edit-threshold', 'activity-edit-continuity', 'activity-edit-confirmation'], set: { 'activity-edit-name': 'Pump renamed', 'activity-edit-threshold': '55' } },
    { name: 'activity messages', body: 'monitors-body', open: 'Messages', wrapper: 'activity-message-form-wrapper', form: 'activity-message-form', cancel: 'activity-message-cancel-btn', ids: ['activity-messageTemplateStarted', 'activity-messageTemplateFinished'], set: { 'activity-messageTemplateFinished': 'done %monitor%' } },
    { name: 'state edit', body: 'state-monitors-body', open: 'Edit', wrapper: 'state-edit-form-wrapper', form: 'state-edit-form', cancel: 'state-edit-cancel-btn', ids: ['state-edit-name', 'state-edit-device', 'state-edit-true-label', 'state-edit-false-label', 'state-edit-active-values'], set: { 'state-edit-true-label': 'Ajar' } },
    { name: 'state messages', body: 'state-monitors-body', open: 'Messages', wrapper: 'state-message-form-wrapper', form: 'state-message-form', cancel: 'state-message-cancel-btn', ids: ['state-messageTemplateStarted', 'state-messageTemplateFinished'], set: { 'state-messageTemplateStarted': 'opened' } },
    { name: 'temperature edit', body: 'temperature-monitors-body', open: 'Edit', wrapper: 'temperature-edit-form-wrapper', form: 'temperature-edit-form', cancel: 'temperature-edit-cancel-btn', ids: ['temperature-edit-name', 'temperature-edit-device', 'temperature-edit-min', 'temperature-edit-max', 'temperature-edit-delay', 'temperature-edit-stale'], set: { 'temperature-edit-max': '7' } },
    { name: 'temperature messages', body: 'temperature-monitors-body', open: 'Messages', wrapper: 'temperature-message-form-wrapper', form: 'temperature-message-form', cancel: 'temperature-message-cancel-btn', ids: ['temperature-messageTemplateTooWarm', 'temperature-messageTemplateTooCold', 'temperature-messageTemplateNormalized', 'temperature-messageTemplateSilent'], set: { 'temperature-messageTemplateSilent': 'quiet %battery%' } },
    { name: 'range edit', body: 'range-monitors-body', open: 'Edit', wrapper: 'range-edit-form-wrapper', form: 'range-edit-form', cancel: 'range-edit-cancel-btn', ids: ['range-edit-name', 'range-edit-device', 'range-edit-min', 'range-edit-max', 'range-edit-delay', 'range-edit-stale', 'range-edit-linked'], set: { 'range-edit-max': '90', 'range-edit-linked': 's1' } },
    { name: 'range messages', body: 'range-monitors-body', open: 'Messages', wrapper: 'range-message-form-wrapper', form: 'range-message-form', cancel: 'range-message-cancel-btn', ids: ['range-messageTemplateTooHigh', 'range-messageTemplateTooLow', 'range-messageTemplateNormalized', 'range-messageTemplateSilent'], set: { 'range-messageTemplateSilent': 'quiet %battery%' } },
    { name: 'voltage edit', body: 'voltage-monitors-body', open: 'Edit', wrapper: 'voltage-edit-form-wrapper', form: 'voltage-edit-form', cancel: 'voltage-edit-cancel-btn', ids: ['voltage-edit-name', 'voltage-edit-device', 'voltage-edit-min', 'voltage-edit-max', 'voltage-edit-stabilization'], set: { 'voltage-edit-max': '245' } },
    { name: 'voltage messages', body: 'voltage-monitors-body', open: 'Messages', wrapper: 'voltage-message-form-wrapper', form: 'voltage-message-form', cancel: 'voltage-message-cancel-btn', ids: ['messageTemplateUndervoltage', 'messageTemplateOvervoltage', 'messageTemplateNormalized'], set: { messageTemplateOvervoltage: 'high %voltage%' } },
  ];
  for (const f of forms) {
    // submitting with nothing open must do nothing
    let m = mark(); submit(f.form); await wait(); rec(f.name + ' | submit while closed', since(m));
    // open, read the pre-filled values
    click(link(f.body, f.open)); await wait();
    rec(f.name + ' | opened', { hidden: hidden(f.wrapper), fields: fields(f.ids) });
    // cancel closes, then a stale submit does nothing
    click($(f.cancel)); await wait();
    m = mark(); submit(f.form); await wait();
    rec(f.name + ' | cancelled', { hidden: hidden(f.wrapper), after: since(m) });
    // open, change, submit
    click(link(f.body, f.open)); await wait();
    Object.entries(f.set).forEach(([id, v]) => { $(id).value = v; });
    m = mark(); submit(f.form); await wait(120);
    rec(f.name + ' | submitted', { hiddenAfter: hidden(f.wrapper), calls: since(m) });
    m = mark(); submit(f.form); await wait();
    rec(f.name + ' | second submit (id cleared)', since(m));
  }
  // The zone form: the monitor's items ticked (a gone one stays), another zone, and a new one
  const zoneItems = () => ['zone-form-energy', 'zone-form-readings'].map((id) => [...$(id).querySelectorAll('label')].map((l) => (l.querySelector('input').checked ? '[x] ' : '[ ] ') + l.textContent));
  const pickZone = (name) => { $('zone-form-zone').value = name; $('zone-form-zone').dispatchEvent(new Event('change', { bubbles: true })); };
  rec('zone | list', $('zone-monitors-body').innerHTML);
  click(link('zone-monitors-body', 'Edit')); await wait();
  rec('zone | edit', { title: $('zone-form-title').textContent, fields: fields(['zone-form-zone', 'zone-form-name', 'zone-form-limit']), items: zoneItems() });
  pickZone('Kitchen');
  rec('zone | edit, other zone', zoneItems());
  let zm = mark(); submit('zone-form'); await wait(120);
  rec('zone | saved', { hidden: hidden('zone-form-wrapper'), calls: since(zm) });
  click($('add-zone-monitor-btn')); await wait(); pickZone('Kitchen');
  rec('zone | add', zoneItems());
  click($('zone-form-readings').querySelector('input')); $('zone-form-limit').value = '5';
  zm = mark(); submit('zone-form'); await wait(120);
  rec('zone | added', since(zm));

  // preview + header text shown in a message form
  click(link('voltage-monitors-body', 'Messages')); await wait();
  rec('voltage message header + preview', { name: $('voltage-message-form-name').textContent, preview: $('voltage-message-preview-undervoltage').textContent });
  click($('voltage-message-cancel-btn'));

  // token inserters: focus a target, put a caret, click a token button
  const insert = async (name, openFn, targetId, btnSelector, focusTarget = true) => {
    await openFn(); const t = $(targetId); t.value = 'abcd';
    if (focusTarget) t.dispatchEvent(new Event('focus'));
    t.setSelectionRange(1, 2);
    click(document.querySelector(btnSelector)); await wait(20);
    const first = t.value;
    t.value = 'abcd'; t.setSelectionRange(0, 0); click(document.querySelector(btnSelector));
    rec('token insert | ' + name, { caretMiddle: first, caretZero: t.value });
  };
  await insert('voltage', async () => { click(link('voltage-monitors-body', 'Messages')); await wait(); }, 'messageTemplateOvervoltage', '.voltage-token-btn[data-token="%voltage%"]');
  click($('voltage-message-cancel-btn'));
  await insert('activity', async () => { click(link('monitors-body', 'Messages')); await wait(); }, 'activity-messageTemplateStarted', '.activity-token-btn[data-token="%power%"]');
  click($('activity-message-cancel-btn'));
  await insert('state', async () => { click(link('state-monitors-body', 'Messages')); await wait(); }, 'state-messageTemplateStarted', '.state-token-btn[data-token="%label%"]');
  click($('state-message-cancel-btn'));
  await insert('group', async () => {}, 'messageTemplateMany', '.token-btn[data-token="%items%"]');

  // Reset and Delete on every list: confirm text, calls, and the list re-fetched afterwards
  for (const [body, labels] of [['monitors-body', ['Reset', 'Delete']], ['state-monitors-body', ['Reset', 'Delete']], ['voltage-monitors-body', ['Reset', 'Delete']], ['temperature-monitors-body', ['Reset', 'Delete']], ['range-monitors-body', ['Reset', 'Delete']]]) {
    for (const label of labels) {
      const m = mark(); click(link(body, label)); await wait(120);
      rec('row action | ' + body + ' | ' + label, { calls: since(m), rowsAfter: $(body).querySelectorAll('.entity-row').length });
    }
  }
  // The three Add forms: the capability family first (a voltage is one choice, whatever its phases), then the zones that
  // have it, then the devices, and the phase or channel only for a device that has several
  const opts = (id) => [...$(id).options].map((o) => o.value + '=' + o.textContent);
  const pick = (id) => ({ family: $(id + '-family').value, families: opts(id + '-family'), zones: opts(id + '-zone'), devices: opts(id + '-device'), device: $(id + '-device').value, which: $(id + '-capability').value, whichOptions: opts(id + '-capability'), whichVisible: !$(id + '-capability-wrap').classList.contains('hidden') });
  const change = (el, value) => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); };
  for (const [kind, button, payload] of [['activity', 'add-activity-monitor-btn', { 'activity-add-name': 'New pump' }], ['voltage', 'add-voltage-monitor-btn', { 'voltage-add-min': '210', 'voltage-add-max': '240' }], ['temperature', 'add-temperature-monitor-btn', { 'temperature-add-max': '8' }], ['range', 'add-range-monitor-btn', { 'range-add-min': '30', 'range-add-linked': 'a1' }], ['state', 'add-state-monitor-btn', {}]]) {
    click($(button)); await wait();
    rec('add ' + kind + ' | opened', pick(kind + '-add'));
    const families = [...$(kind + '-add-family').options].map((o) => o.value).filter(Boolean);
    if (families.length > 1) { change($(kind + '-add-family'), families[families.length - 1]); await wait(); rec('add ' + kind + ' | other family', Object.assign(pick(kind + '-add'), { activeValuesHidden: kind === 'state' ? $('state-add-active-values-wrap').classList.contains('hidden') : null })); }
    const zones = [...$(kind + '-add-zone').options].map((o) => o.value).filter(Boolean);
    if (zones.length) { change($(kind + '-add-zone'), zones[0]); await wait(); rec('add ' + kind + ' | zone ' + zones[0], pick(kind + '-add')); }
    Object.entries(payload).forEach(([id, v]) => { $(id).value = v; });
    const m = mark(); submit(kind + '-add-form'); await wait(120);
    rec('add ' + kind + ' | submitted', since(m));
    click($(kind + '-add-cancel-btn')); await wait();
  }
  // A device with several phases: choosing it shows the phase step, and the phase chosen is what gets sent
  click($('add-voltage-monitor-btn')); await wait();
  change($('voltage-add-device'), 'd5'); await wait();
  const phases = pick('voltage-add');
  change($('voltage-add-capability'), 'measure_voltage.b'); $('voltage-add-min').value = '210'; $('voltage-add-max').value = '240';
  const pm = mark(); submit('voltage-add-form'); await wait(120);
  rec('add voltage | a device with phases', { phases, sent: since(pm) });
  click($('voltage-add-cancel-btn')); await wait();

  // State: by default only capabilities that read as a state; the checkbox lists every capability
  click($('add-state-monitor-btn')); await wait();
  const stateIds = () => [...$('state-add-family').options].map((o) => o.value);
  const defaultIds = stateIds();
  $('state-add-show-all').checked = true; $('state-add-show-all').dispatchEvent(new Event('change', { bubbles: true })); await wait();
  const allIds = stateIds();
  rec('add state | state-like only by default, everything with show-all', { defaultIds, extraWithShowAll: allIds.filter((id) => defaultIds.indexOf(id) === -1) });
  $('state-add-show-all').checked = false; $('state-add-show-all').dispatchEvent(new Event('change', { bubbles: true })); await wait();
  rec('add state | back to the short list', { ids: stateIds() });
  click($('state-add-cancel-btn')); await wait();

  // Default message language: the options, choosing one, and the group's Fill default wording using the app's wording
  const lang = $('message-language');
  rec('message language | options', { options: [...lang.options].map((o) => o.value + '=' + o.textContent), value: lang.value });
  let lm = mark(); lang.value = 'pt'; lang.dispatchEvent(new Event('change')); await wait(120);
  rec('message language | chosen', { calls: since(lm), value: lang.value });
  $('type').value = 'contact'; $('expectedState').value = 'false';
  ['messageTemplateZero', 'messageTemplateOne', 'messageTemplateMany'].forEach((id) => { $(id).value = ''; });
  lm = mark(); click($('fill-wording-btn')); await wait(120);
  rec('fill default wording', { calls: since(lm), fields: fields(['messageTemplateZero', 'messageTemplateOne', 'messageTemplateMany']) });
  // a week period hides the actions
  rec('actions per list on day period', ['monitors-body', 'state-monitors-body', 'voltage-monitors-body', 'temperature-monitors-body', 'range-monitors-body'].map((id) => [...$(id).querySelectorAll('.btn-link')].map((b) => b.textContent)));
  // The "..." menu of the monitor lists: what stays on the row and what is in the menu; an item closes the menu
  rec('row menu | what stays and what is in the menu', ['monitors-body', 'state-monitors-body', 'voltage-monitors-body', 'temperature-monitors-body', 'range-monitors-body'].map((id) => {
    const row = $(id).querySelector('.entity-row');
    return { onRow: [...row.querySelectorAll('.entity-actions > .btn-link')].map((b) => b.textContent), inMenu: [...row.querySelectorAll('.more-menu .btn-link')].map((b) => b.textContent) };
  }));
  const menu = $('monitors-body').querySelector('.more-menu'); menu.open = true;
  click([...menu.querySelectorAll('.btn-link')].find((b) => b.textContent === 'Pattern')); await wait(150);
  rec('row menu | an item closes the menu and opens its window', { menuOpen: menu.open, patternHidden: hidden('pattern-wrapper') });
  click($('pattern-close-btn'));
  // "Search device" in the Add forms narrows the device list by name, and clearing it brings the list back
  click($('add-activity-monitor-btn')); await wait();
  const searchBox = $('activity-add-search'); const deviceList = () => [...$('activity-add-device').options].map((o) => o.textContent);
  const allDevices = deviceList();
  searchBox.value = 'pump'; searchBox.dispatchEvent(new Event('input', { bubbles: true }));
  const narrowed = deviceList();
  searchBox.value = 'zzz-nothing'; searchBox.dispatchEvent(new Event('input', { bubbles: true }));
  const none = deviceList();
  searchBox.value = ''; searchBox.dispatchEvent(new Event('input', { bubbles: true }));
  rec('add activity | search device', { allDevices, narrowed, none, cleared: deviceList().length === allDevices.length });
  click($('activity-add-cancel-btn'));
  // "Fill default wording" on the three monitor message forms: fills empty boxes at once, asks before overwriting text
  for (const [name, body, wrapper, button, ids] of [
    ['activity', 'monitors-body', 'activity-message-form-wrapper', 'activity-message-fill-btn', ['activity-messageTemplateStarted', 'activity-messageTemplateFinished']],
    ['state', 'state-monitors-body', 'state-message-form-wrapper', 'state-message-fill-btn', ['state-messageTemplateStarted', 'state-messageTemplateFinished']],
    ['voltage', 'voltage-monitors-body', 'voltage-message-form-wrapper', 'voltage-message-fill-btn', ['messageTemplateUndervoltage', 'messageTemplateOvervoltage', 'messageTemplateNormalized']]
  ]) {
    click(link(body, 'Messages')); await wait();
    ids.forEach((id) => { $(id).value = ''; });
    click($(button)); await wait(120);
    const filled = fields(ids);
    $(ids[0]).value = 'my own text';
    const fm = mark(); click($(button)); await wait(120);
    rec('fill default wording | ' + name + ' message form', { filled, confirmAsked: since(fm).filter((x) => x.confirm).length, afterConfirm: fields(ids) });
    click($(wrapper.replace('-form-wrapper', '-cancel-btn')));
  }
  return trace;
};
