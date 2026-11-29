const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const context = { ObjC: { import() {}, bindFunction() {} } };
const source = fs.readFileSync(path.join(__dirname, '../workflows/screen-off/screen-control.js'), 'utf8');
vm.runInNewContext(source, context);

const app = '/Applications/Lunar.app/Contents/MacOS/Lunar';
const helper = '/Applications/Lunar.app/Contents/Helpers/lunarCLI';

function record(exists) {
  const calls = [];
  return {
    calls,
    run(args) {
      return context.lunarCommand(app, args, exists, (executable, arguments_, label) => {
        calls.push({ executable, args: Array.from(arguments_), label });
        return 'response';
      });
    },
  };
}

test('Lunar 7 reads use the dedicated helper and the classic response format', () => {
  const command = record(candidate => candidate === helper);
  assert.equal(command.run(['displays', '--json']), 'response');
  assert.deepEqual(command.calls, [{ executable: helper, args: ['v1', '--remote', 'displays', '--json'], label: 'Lunar' }]);
});

test('Lunar Darken uses the modern power command on the selected display', () => {
  const command = record(candidate => candidate === helper);
  command.run(['power', 'off', '--method', 'darken', '--display', 'saved-display-serial']);
  assert.deepEqual(command.calls, [{
    executable: helper,
    args: ['power', 'off', '--method', 'darken', '--display', 'saved-display-serial'],
    label: 'Lunar',
  }]);
});

test('Darken reports an unsupported Lunar version without starting the app', () => {
  const command = record(() => false);
  assert.throws(() => command.run(['power', 'off']), /requires Lunar 7/);
  assert.deepEqual(command.calls, []);
});

test('single-screen BlackOut settings use the modern Lunar CLI', () => {
  const command = record(candidate => candidate === helper);
  const args = ['settings', 'get', 'allowBlackOutOnSingleScreen', '--json'];
  command.run(args);
  assert.deepEqual(command.calls[0], { executable: helper, args, label: 'Lunar' });
});

test('external display power commands disconnect and reconnect the saved Lunar display', () => {
  const target = { serial: 'saved-display-serial', method: 'disconnect' };
  const command = record(candidate => candidate === helper);
  command.run(context.displayPowerArgs(target, true));
  command.run(context.displayPowerArgs(target, false));
  assert.deepEqual(command.calls.map(call => call.args), [
    ['power', 'off', '--method', 'disconnect', '--display', target.serial, '--force'],
    ['power', 'on', '--method', 'disconnect', '--display', target.serial],
  ]);
});

test('a Darken session saved by an older workflow still restores with Darken', () => {
  const target = { serial: 'saved-display-serial' };
  assert.deepEqual(Array.from(context.displayPowerArgs(target, false)),
    ['power', 'on', '--method', 'darken', '--display', target.serial]);
});

test('a disconnected display is off even when Lunar reports BlackOut false', () => {
  const target = { method: 'disconnect' };
  const offline = { id: 5, active: false, blackout: false };
  const online = { id: 5, active: true, blackout: false };
  assert.equal(context.displayPowerReached(target, offline, true, () => false), true);
  assert.equal(context.displayPowerReached(target, online, true, () => false), false);
  assert.equal(context.displayPowerReached(target, offline, true, () => true), false);
  assert.equal(context.displayPowerReached(target, offline, false, () => false), false);
  assert.equal(context.displayPowerReached(target, online, false, () => false), false);
  assert.equal(context.displayPowerReached(target, online, false, () => true), true);
});

test('a saved main-app path restores pause state through the new helper after upgrading Lunar', () => {
  const command = record(candidate => candidate === helper);
  command.run(['displays', '--all', 'saved-display-serial', 'adaptivePaused', 'false']);
  assert.deepEqual(command.calls[0], {
    executable: helper,
    args: ['v1', '--remote', 'displays', '--all', 'saved-display-serial', 'adaptivePaused', 'false'],
    label: 'Lunar',
  });
});

test('older Lunar versions retain the remote-only legacy entry point', () => {
  const command = record(() => false);
  command.run(['displays', '--json']);
  assert.deepEqual(command.calls, [{ executable: app, args: ['@', '--remote', 'displays', '--json'], label: 'Lunar' }]);
});

test('an unavailable running app does not fall back to launching the GUI', () => {
  const calls = [];
  assert.throws(() => context.lunarCommand(app, ['displays', '--json'], () => true, (executable) => {
    calls.push(executable);
    throw new Error('Lunar is not running');
  }), /Lunar is not running/);
  assert.deepEqual(calls, [helper]);
});
