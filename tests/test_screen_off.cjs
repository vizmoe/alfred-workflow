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
