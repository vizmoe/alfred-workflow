const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const nativeSource = fs.readFileSync(path.join(__dirname, '../workflows/screen-off/native-display.js'), 'utf8');
const controlSource = fs.readFileSync(path.join(__dirname, '../workflows/screen-off/screen-control.js'), 'utf8');

function loadControl() {
  const context = { ObjC: { import() {}, bindFunction() {} } };
  vm.runInNewContext(controlSource, context);
  return context;
}

function nativeDisplaySession({ builtin = true, recoveryDisplay = false, unlisted = false, initialBrightness = 0.64, initialAutoBrightness = true } = {}) {
  const changes = [];
  const brightnessChanges = [];
  const autoBrightnessChanges = [];
  let currentBrightness = initialBrightness;
  let currentAutoBrightness = initialAutoBrightness;
  const online = new Set(builtin ? [1, 5] : [5]);
  if (recoveryDisplay) online.add(30);
  if (unlisted) online.delete(5);
  const native = {
    ObjC: { import() {}, bindFunction() {}, unwrap: value => value },
    Ref: () => [],
    delay() {},
    $: {
      NSScreen: {
        get screens() {
          return { js: [...online].map(id => ({ localizedName: String(id), deviceDescription: { objectForKey: () => id } })) };
        },
      },
      NSBundle: { bundleWithPath: () => ({ load: true }) },
      CGDisplayVendorNumber: id => unlisted && id === 5 && !online.has(id) ? 4294967295 : 12,
      CGDisplayModelNumber: () => 34,
      CGDisplaySerialNumber: id => id * 100,
      CGDisplayUnitNumber: id => id,
      CGDisplayIsBuiltin: id => Number(id === 1),
      CGDisplayIsOnline: id => Number(online.has(id)),
      CGDisplayIsActive: id => Number(online.has(id)),
      DisplayServicesGetBrightness(id, ref) { ref[0] = currentBrightness; return 0; },
      DisplayServicesSetBrightness(id, value) {
        currentBrightness = value;
        brightnessChanges.push({ id, value });
        return 0;
      },
      DisplayServicesAmbientLightCompensationEnabled(id, ref) { ref[0] = currentAutoBrightness; return 0; },
      DisplayServicesEnableAmbientLightCompensation(id, enabled) {
        currentAutoBrightness = enabled;
        autoBrightnessChanges.push({ id, enabled });
        return 0;
      },
      CGBeginDisplayConfiguration(ref) { ref[0] = {}; return 0; },
      SLSConfigureDisplayEnabled(config, id, enabled) { Object.assign(config, { id, enabled }); return 0; },
      CGCompleteDisplayConfiguration({ id, enabled }, scope) {
        changes.push({ id, enabled, scope });
        if (enabled) online.add(id);
        else online.delete(id);
        return 0;
      },
      kCGConfigureForSession: 1,
    },
  };
  vm.runInNewContext(nativeSource, native);
  return {
    changes,
    brightnessChanges,
    autoBrightnessChanges,
    action: (action, target) => JSON.parse(native.run([action, JSON.stringify(target)])),
  };
}

test('virtual display keeps a recovery output while disconnecting the sole external monitor', () => {
  const session = nativeDisplaySession({ builtin: false, recoveryDisplay: true });
  const target = { displayID: 5, fingerprint: '12:34:500:5', builtin: false, recoveryDisplayID: 30 };
  assert.equal(session.action('off', target), true);
  assert.equal(session.action('on', target), true);
  assert.deepEqual(session.changes, [{ id: 5, enabled: false, scope: 1 }, { id: 5, enabled: true, scope: 1 }]);
});

test('native disconnection and recovery use the matching display for this login session', () => {
  const session = nativeDisplaySession({ recoveryDisplay: true });
  const target = { displayID: 5, fingerprint: '12:34:500:5', builtin: false, recoveryDisplayID: 30 };
  assert.equal(session.action('off', target), true);
  assert.equal(session.action('on', { ...target, fingerprint: '12:34:900:5' }), false);
  assert.equal(session.action('on', target), true);
  assert.deepEqual(session.changes, [{ id: 5, enabled: false, scope: 1 }, { id: 5, enabled: true, scope: 1 }]);
});

test('native disconnection requires the temporary recovery display', () => {
  const session = nativeDisplaySession({ builtin: false });
  const target = { displayID: 5, fingerprint: '12:34:500:5', builtin: false };
  assert.throws(() => session.action('off', target), /temporary recovery display is unavailable/);
  assert.deepEqual(session.changes, []);
});


test('recovering an unlisted output requires explicit permission from the owning session', () => {
  const session = nativeDisplaySession({ builtin: false, unlisted: true });
  const target = { displayID: 5, fingerprint: '12:34:500:5', builtin: false };
  assert.equal(session.action('on', target), false);
  assert.deepEqual(session.changes, []);
  assert.equal(session.action('on', { ...target, recoverUnlisted: true }), true);
  assert.deepEqual(session.changes, [{ id: 5, enabled: true, scope: 1 }]);
});

test('native brightness turns the built-in backlight off without disconnecting and restores both settings on wake', () => {
  const session = nativeDisplaySession({ builtin: true, initialBrightness: 0.64, initialAutoBrightness: true });
  const target = {
    displayID: 1,
    fingerprint: '12:34:100:1',
    builtin: true,
    method: 'native-brightness',
    brightness: 0.64,
    automaticBrightness: true,
  };
  assert.equal(session.action('off', target), true);
  assert.deepEqual(session.brightnessChanges, [{ id: 1, value: 0 }]);
  assert.deepEqual(session.autoBrightnessChanges, [{ id: 1, enabled: false }]);
  assert.deepEqual(session.changes, []);

  assert.equal(session.action('on', target), true);
  assert.deepEqual(session.brightnessChanges, [{ id: 1, value: 0 }, { id: 1, value: 0.64 }]);
  assert.deepEqual(session.autoBrightnessChanges, [{ id: 1, enabled: false }, { id: 1, enabled: true }]);
  assert.deepEqual(session.changes, []);
});

test('external disconnection uses an online built-in display as anchor without a virtual display', () => {
  const session = nativeDisplaySession({ builtin: true, recoveryDisplay: false });
  const external = { displayID: 5, fingerprint: '12:34:500:5', builtin: false };
  assert.equal(session.action('off', external), true);
  assert.deepEqual(session.changes, [{ id: 5, enabled: false, scope: 1 }]);

  const builtinTarget = { displayID: 1, fingerprint: '12:34:100:1', builtin: true };
  assert.throws(() => session.action('off', builtinTarget), /temporary recovery display is unavailable/);
});

test('session planning keeps the built-in display on native brightness and reserves virtual recovery for external-only layouts', () => {
  const control = loadControl();
  const builtin = { displayID: 1, name: 'Built-in Retina Display', fingerprint: '1552:41041:4251086178:0', builtin: true };
  const external = { displayID: 5, name: 'DELL U2720QM', fingerprint: '4268:16830:1112553804:4', builtin: false };

  const builtinOnly = control.planSessionTargets([builtin], () => ({ brightness: 0.64, automaticBrightness: false }));
  assert.equal(builtinOnly.needsRecoveryDisplay, false);
  assert.equal(builtinOnly.targets.length, 1);
  assert.equal(builtinOnly.targets[0].method, 'native-brightness');
  assert.equal(builtinOnly.targets[0].brightness, 0.64);

  const mixed = control.planSessionTargets([builtin, external], () => ({ brightness: 0.64, automaticBrightness: true }));
  assert.equal(mixed.needsRecoveryDisplay, false);
  assert.deepEqual(Array.from(mixed.targets, t => [t.displayID, t.method]), [
    [5, 'native-disconnect'],
    [1, 'native-brightness'],
  ]);

  const externalOnly = control.planSessionTargets([external], () => {
    throw new Error('should not read backlight without a built-in display');
  });
  assert.equal(externalOnly.needsRecoveryDisplay, true);
  assert.deepEqual(Array.from(externalOnly.targets, t => [t.displayID, t.method]), [
    [5, 'native-disconnect'],
  ]);

  const alreadyDarkBuiltin = control.planSessionTargets([builtin, external], () => ({ brightness: 0, automaticBrightness: false }));
  assert.equal(alreadyDarkBuiltin.needsRecoveryDisplay, false);
  assert.deepEqual(Array.from(alreadyDarkBuiltin.targets, t => [t.displayID, t.method]), [
    [5, 'native-disconnect'],
  ]);
});

test('session off check verifies built-in backlight is dark and external displays are disconnected', () => {
  const control = loadControl();
  const builtin = { displayID: 1, fingerprint: '1552:41041:4251086178:0', builtin: true };
  const external = { displayID: 5, fingerprint: '4268:16830:1112553804:4', builtin: false };

  assert.equal(control.isSessionOff([], () => null), true);
  assert.equal(control.isSessionOff([external], () => null), false);
  assert.equal(control.isSessionOff([builtin], () => ({ brightness: 0 })), true);
  assert.equal(control.isSessionOff([builtin], () => ({ brightness: 0.4 })), false);
  assert.equal(control.isSessionOff([builtin, external], () => ({ brightness: 0 })), false);
});

test('Lunar CLI command uses Helpers/lunarCLI v1 --remote on Lunar 7 and falls back to the app binary', () => {
  const control = loadControl();
  const app = '/Applications/Lunar.app/Contents/MacOS/Lunar';
  const helper = '/Applications/Lunar.app/Contents/Helpers/lunarCLI';
  const calls = [];
  const exec = (executable, args, label) => {
    calls.push({ executable, args: Array.from(args), label });
    return 'ok';
  };

  assert.equal(control.lunarCommand(app, ['displays', 'builtin', '--json'], p => p === helper, exec), 'ok');
  assert.equal(control.lunarCommand(app, ['displays', 'builtin', '--json'], () => false, exec), 'ok');
  assert.deepEqual(calls, [
    { executable: helper, args: ['v1', '--remote', 'displays', 'builtin', '--json'], label: 'Lunar' },
    { executable: app, args: ['@', '--remote', 'displays', 'builtin', '--json'], label: 'Lunar' },
  ]);
});

test('state validators accept native-brightness, native-disconnect, and Lunar panel entries', () => {
  const control = loadControl();
  assert.equal(control.validTarget({
    displayID: 1,
    fingerprint: '1552:41041:4251086178:0',
    builtin: true,
    method: 'native-brightness',
    brightness: 0.64,
    automaticBrightness: false,
  }), true);
  assert.equal(control.validLunarTarget({ serial: '37D8832A-2D66-02CA-B9F7-8F30A301B230', name: 'Built-in Retina Display' }), true);
  assert.equal(control.validLunarTarget({ serial: '', name: 'Built-in Retina Display' }), false);
});
