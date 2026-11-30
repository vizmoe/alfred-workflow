const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const nativeSource = fs.readFileSync(path.join(__dirname, '../workflows/screen-off/native-display.js'), 'utf8');

function nativeDisplaySession({ builtin = true, recoveryDisplay = false, unlisted = false } = {}) {
  const changes = [];
  const online = new Set(builtin ? [1, 5] : [5]);
  if (recoveryDisplay) online.add(30);
  if (unlisted) online.delete(5);
  const native = {
    ObjC: { import() {}, bindFunction() {}, unwrap: value => value },
    Ref: () => [],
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
  return { changes, action: (action, target) => JSON.parse(native.run([action, JSON.stringify(target)])) };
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
