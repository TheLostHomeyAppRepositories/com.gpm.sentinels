'use strict';
// The app class is assembled from mixin modules under lib/app/. Nothing here starts the app; it only
// checks the wiring, which a plain syntax check can't: that every method the code calls on `this` (or the
// API routes and widgets call on homey.app) still exists after the split.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp } = require('./helpers/fake-app');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const mixinFiles = fs.readdirSync(path.join(root, 'lib', 'app')).filter((f) => f.endsWith('.js') && f !== 'constants.js');
const appSources = ['app.js', ...mixinFiles.map((f) => `lib/app/${f}`)];
const callsOn = (text, receiver) => [...text.matchAll(new RegExp(`${receiver}\\.([A-Za-z_][A-Za-z0-9_]*)\\(`, 'g'))].map((m) => m[1]);

test('every method the app calls on `this` is defined on the class (or set up in onInit)', () => {
  const App = loadApp();
  // Objects created in onInit and callable methods placed on `this` there are properties, not prototype methods.
  const instanceProps = new Set(['log', 'error']);
  for (const file of appSources) {
    for (const name of callsOn(read(file), 'this')) {
      if (instanceProps.has(name)) continue;
      assert.equal(typeof App.prototype[name], 'function', `${file} calls this.${name}() but the class has no such method`);
    }
  }
});

test('every method the API routes and widgets call on homey.app exists', () => {
  const App = loadApp();
  const files = ['api.js', ...fs.readdirSync(path.join(root, 'widgets')).map((w) => `widgets/${w}/api.js`).filter((f) => fs.existsSync(path.join(root, f)))];
  for (const file of files) {
    for (const name of callsOn(read(file), 'homey\\.app')) {
      assert.equal(typeof App.prototype[name], 'function', `${file} calls homey.app.${name}() but the class has no such method`);
    }
  }
});

test('no method is defined twice across the mixins and the class body', () => {
  const declared = [...read('app.js').matchAll(/^ {2}(?:async )?([A-Za-z_][A-Za-z0-9_]*)\(.*\) \{/gm)].map((m) => m[1]);
  const seen = new Map(declared.map((name) => [name, 'app.js']));
  for (const file of mixinFiles) {
    for (const name of Object.keys(require(path.join(root, 'lib', 'app', file)))) {
      assert.ok(!seen.has(name), `${name} is defined in both ${seen.get(name)} and lib/app/${file}`);
      seen.set(name, `lib/app/${file}`);
    }
  }
});

// A call made from inside an API route has been seen to never resolve, so a route that reaches the Homey API
// (an awaited this.gateway call) goes through inAppContext. Only a direct await in the app method is looked for;
// cancelling a subscription is not a call to the API.
test('every API route that calls an app method using the Homey API runs it in inAppContext', () => {
  const methodStart = /^ {2}(?:async )?([A-Za-z_][A-Za-z0-9_]*)\(/gm;
  const blocks = (text) => {
    const found = [...text.matchAll(methodStart)];
    return found.map((m, i) => ({ name: m[1], body: text.slice(m.index, i + 1 < found.length ? found[i + 1].index : text.length) }));
  };
  const methods = mixinFiles.flatMap((f) => blocks(read(`lib/app/${f}`)));
  const touching = new Set(methods.filter((b) => b.body.includes('await this.gateway.')).map((b) => b.name));
  // The Temperature and Range methods only hand over to the ones they share (limits.js).
  for (const { name, body } of methods) if (/(?:return|await) this\._\w*Limit\w*\(/.test(body) && callsOn(body, 'this').some((called) => touching.has(called))) touching.add(name);
  assert.ok(touching.has('_createTemperatureMonitor') && touching.has('_createRangeMonitor'));
  const files = ['api.js', ...fs.readdirSync(path.join(root, 'widgets')).map((w) => `widgets/${w}/api.js`).filter((f) => fs.existsSync(path.join(root, f)))];
  const missing = files.flatMap((file) => blocks(read(file))
    .filter((route) => !route.body.includes('inAppContext') && [...touching].some((name) => route.body.includes(`homey.app.${name}(`)))
    .map((route) => `${file}: ${route.name}`));
  assert.deepEqual(missing, []);
});

// From Homey 13.7.1 on, a call outside the manifest's apiScopes is refused, and a scope added in a later version stops that
// version from installing by itself. So the scopes are exactly what the gateway's calls need, and all of them read-only.
test('apiScopes in the manifest are the scopes of the Homey API calls the gateway makes, all read-only', () => {
  const { managers } = require('homey-api/assets/specifications/HomeyAPIV3Local.json');
  const calls = [...read('lib/homey-device-gateway.js').matchAll(/\bapi\.([a-z]+)\.([A-Za-z]+)\(/g)];
  assert.ok(calls.length >= 8);
  const needed = new Set(calls.flatMap(([call, manager, operation]) => {
    const found = managers[`Manager${manager[0].toUpperCase()}${manager.slice(1)}`]?.operations[operation];
    assert.ok(found, `${call} is not in the Homey API`);
    return found.scopes;
  }));
  const declared = JSON.parse(read('app.json')).apiScopes;
  assert.deepEqual([...declared].sort(), [...needed].sort());
  assert.ok(declared.every((scope) => scope.endsWith('.readonly')));
});
