ObjC.import('Cocoa');
ObjC.import('CoreGraphics');

// Only aggregate hardware activity is observed. No key contents, event taps,
// idle resets, power assertions, or authentication settings are involved.
ObjC.bindFunction('CGEventSourceCounterForEventType', ['unsigned int', ['int', 'unsigned int']]);
ObjC.bindFunction('CGEventSourceSecondsSinceLastEventType', ['double', ['int', 'unsigned int']]);
ObjC.bindFunction('open', ['int', ['char *', 'int']]);
ObjC.bindFunction('flock', ['int', ['int', 'int']]);
ObjC.bindFunction('close', ['int', ['int']]);
ObjC.bindFunction('kill', ['int', ['int', 'int']]);
ObjC.bindFunction('getppid', ['int', []]);

function lunarCommand(path, args, exists, execute) {
    var helper = path.replace(/\/MacOS\/[^/]+$/, '/Helpers/lunarCLI');
    var hasHelper = helper !== path && exists(helper);
    if (['power', 'settings'].indexOf(args[0]) >= 0) {
        if (!hasHelper) throw new Error('Screen Off requires Lunar 7 with the power CLI.');
        return execute(helper, args, 'Lunar');
    }
    if (hasHelper) return execute(helper, ['v1', '--remote'].concat(args), 'Lunar');
    return execute(path, ['@', '--remote'].concat(args), 'Lunar');
}

function displayPowerArgs(target, off) {
    var method = target.method || 'darken';
    var args = ['power', off ? 'off' : 'on', '--method', method, '--display', target.serial];
    if (off && method === 'disconnect') args.push('--force');
    return args;
}

function displayPowerReached(target, entry, off, isOnline) {
    if (!entry) return false;
    if (target.method === 'disconnect') {
        return isOnline(Number(entry.id)) === !off && entry.active === !off;
    }
    return entry.blackout === off;
}

function isNative(target) {
    return target.method === 'native-brightness' || target.method === 'native-disconnect';
}

function targetKey(target) {
    return isNative(target) ? target.fingerprint : target.serial;
}

function run(argv) {
    var action = argv[0] || 'toggle';
    if (['status', 'off', 'on', 'toggle', 'watch', 'recover'].indexOf(action) < 0) {
        throw new Error('Unknown action. Use screenoff, screenon, or screentoggle.');
    }
    var fm = $.NSFileManager.defaultManager;
    var environment = $.NSProcessInfo.processInfo.environment;
    var dataDir = ObjC.unwrap(environment.objectForKey('alfred_workflow_data')) ||
        ObjC.unwrap($.NSHomeDirectory()) + '/Library/Application Support/Alfred/Workflow Data/moe.viz.screen-off.alfred';
    var statePath = dataDir + '/blackout.json';

    function scriptPath() {
        var args = $.NSProcessInfo.processInfo.arguments.js.map(function (x) { return ObjC.unwrap(x); });
        var script = args.find(function (x) { return /screen-control\.js$/.test(x); });
        if (!script) throw new Error('Cannot locate the display control script.');
        return script;
    }

    function readJSON(path) {
        if (!fm.fileExistsAtPath(path)) return null;
        try {
            return JSON.parse(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, Ref())));
        } catch (_) { return null; }
    }
    function writeJSON(path, value) {
        if (!$(JSON.stringify(value)).writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, Ref())) {
            throw new Error('Cannot save the original display state. Screen off was cancelled.');
        }
    }
    function remove(path) {
        if (fm.fileExistsAtPath(path)) fm.removeItemAtPathError(path, Ref());
    }
    function readState() {
        var state = readJSON(statePath);
        if (!state && !fm.fileExistsAtPath(statePath)) return null;
        if (!state || !Array.isArray(state.targets) || !state.targets.every(function (target) {
            if (target && isNative(target)) {
                return typeof target.fingerprint === 'string' && Number.isInteger(target.displayID) &&
                    (target.method === 'native-disconnect' ||
                        (Number.isFinite(target.brightness) && target.brightness >= 0 && target.brightness <= 1));
            }
            return typeof target.serial === 'string' && target.serial.length > 0 &&
                [undefined, 'darken', 'disconnect'].indexOf(target.method) >= 0 &&
                typeof target.adaptivePaused === 'boolean' && typeof target.unmanaged === 'boolean';
        })) throw new Error('Saved Lunar restore state is invalid. Screen off was cancelled.');
        return state;
    }
    // kCGAnyInputEventType also counts non-input window/system traffic. Track
    // mouse, keyboard, modifier, media-key, scroll, and tablet counters instead.
    var inputTypes = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 14, 22, 23, 24, 25, 26, 27];
    function inputCount() {
        return inputTypes.map(function (type) { return $.CGEventSourceCounterForEventType(1, type); }).join(',');
    }
    function inputIdleTime() {
        return Math.min.apply(null, inputTypes.map(function (type) {
            return $.CGEventSourceSecondsSinceLastEventType(1, type);
        }));
    }
    function alive(state) {
        return !!(state && state.armed && Number.isInteger(state.watcherPID) && state.watcherPID > 1 && $.kill(state.watcherPID, 0) === 0);
    }
    function ensureDataDir() {
        if (!fm.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(dataDir, true, $.NSDictionary.dictionary, Ref())) {
            throw new Error('Cannot save the original display state. Screen off was cancelled.');
        }
    }
    function withLock(callback, nonblocking) {
        var lockPath = dataDir + '/control.lock';
        // JXA cannot reliably marshal open()'s variadic mode argument on ARM.
        // Create the persistent inode with Foundation, then open without O_CREAT.
        if (!fm.fileExistsAtPath(lockPath)) {
            var attributes = $.NSMutableDictionary.dictionary;
            attributes.setObjectForKey($(384), $.NSFilePosixPermissions);
            fm.createFileAtPathContentsAttributes(lockPath, $.NSData.data, attributes);
        }
        var fd = $.open($(lockPath).UTF8String, 2);
        if (fd < 0) throw new Error('Cannot save the display state or open its lock file.');
        var deadline = Date.now() + 10000;
        try {
            while ($.flock(fd, 6) !== 0) {
                if (nonblocking) return false;
                if (Date.now() > deadline) throw new Error('Another display action is still running. Try again.');
                delay(0.05);
            }
            return callback();
        } finally { $.close(fd); }
    }
    function command(path, args, label) {
        var task = $.NSTask.alloc.init;
        task.launchPath = path;
        task.arguments = $(args);
        task.standardInput = $.NSFileHandle.fileHandleWithNullDevice;
        // File-backed output avoids a full pipe blocking a large Lunar JSON reply.
        var prefix = ObjC.unwrap($.NSTemporaryDirectory()) + 'screenoff-' + ObjC.unwrap($.NSUUID.UUID.UUIDString);
        var outPath = prefix + '.out';
        var errPath = prefix + '.err';
        var attributes = $.NSMutableDictionary.dictionary;
        attributes.setObjectForKey($(384), $.NSFilePosixPermissions);
        fm.createFileAtPathContentsAttributes(outPath, $.NSData.data, attributes);
        fm.createFileAtPathContentsAttributes(errPath, $.NSData.data, attributes);
        var output = $.NSFileHandle.fileHandleForWritingAtPath(outPath);
        var errors = $.NSFileHandle.fileHandleForWritingAtPath(errPath);
        task.standardOutput = output;
        task.standardError = errors;
        try {
            if (!task.launchAndReturnError(Ref())) throw new Error('Cannot start ' + label + '. Screen off was cancelled.');
            var deadline = Date.now() + 5000;
            while (task.isRunning && Date.now() < deadline) delay(0.02);
            if (task.isRunning) {
                task.terminate;
                delay(0.1);
                if (task.isRunning) $.kill(task.processIdentifier, 9);
                task.waitUntilExit;
                throw new Error(label + ' did not respond. Retry screenon to restore saved state.');
            }
            task.waitUntilExit;
            var text = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(outPath, $.NSUTF8StringEncoding, Ref())).trim();
            var error = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(errPath, $.NSUTF8StringEncoding, Ref())).trim();
            if (task.terminationStatus !== 0) throw new Error(label + ': ' + (error || text || 'Display command failed.'));
            return text;
        } finally {
            output.closeFile;
            errors.closeFile;
            remove(outPath);
            remove(errPath);
        }
    }
    function native(action, target) {
        var helper = scriptPath().replace(/screen-control\.js$/, 'native-display.js');
        var args = ['-l', 'JavaScript', helper, action];
        if (target) args.push(JSON.stringify(target));
        return JSON.parse(command('/usr/bin/osascript', args, 'macOS display service'));
    }
    function runningLunar() {
        return $.NSRunningApplication.runningApplicationsWithBundleIdentifier('fyi.lunar.Lunar').js[0];
    }
    function lunar(args) {
        var app = runningLunar();
        if (!app) throw new Error('Open Lunar, then retry the display action.');
        var path = ObjC.unwrap(app.executableURL.path);
        return lunarCommand(path, args, function (candidate) { return fm.fileExistsAtPath(candidate); }, command);
    }
    function lunarDisplays() {
        try {
            return Object.values(JSON.parse(lunar(['displays', '--all', '--json'])));
        } catch (error) {
            throw new Error('Cannot read Lunar display state: ' + error);
        }
    }
    function snapshot() {
        var screens = native('list');
        if (!screens.length) return [];
        if (screens.some(function (screen) { return screen.builtin; }) && screens.every(function (screen) { return screen.fingerprint; })) {
            return screens.map(function (screen) {
                if (!screen.builtin) return Object.assign(screen, {method: 'native-disconnect', blackout: false});
                var backlight = native('read', screen);
                if (!backlight) throw new Error('The built-in display is unavailable.');
                return Object.assign(screen, backlight, {method: 'native-brightness', blackout: backlight.brightness < 0.0001});
            });
        }
        var entries = lunarDisplays();
        return screens.map(function (screen) {
            var name = screen.name;
            var entry = entries.find(function (candidate) { return candidate.active && Number(candidate.id) === screen.displayID; });
            if (!entry || typeof entry.serial !== 'string' || !entry.serial ||
                typeof entry.blackout !== 'boolean' || typeof entry.unmanaged !== 'boolean' ||
                typeof entry.adaptivePaused !== 'boolean') {
                throw new Error('Lunar did not report a restorable state for ' + name + '.');
            }
            return {serial: entry.serial, name: name, blackout: entry.blackout, builtin: screen.builtin,
                unmanaged: entry.unmanaged, adaptivePaused: entry.adaptivePaused};
        });
    }
    function lunarManagedPanel(target) {
        if (!target || !runningLunar()) return null;
        var entry = lunarDisplays().find(function (display) { return display.active && Number(display.id) === target.displayID; });
        if (!entry || typeof entry.serial !== 'string' || entry.unmanaged !== false) return null;
        return {serial: entry.serial, name: target.name};
    }
    function setLunarProperty(target, property, value) {
        var key = property + ':';
        var values = lunar(['displays', '--all', target.serial, property, String(value)])
            .split('\n').map(function (line) { return line.trim(); })
            .filter(function (line) { return line.indexOf(key) === 0; });
        if (values.length !== 1 || values[0] !== key + ' ' + value) {
            throw new Error('Lunar did not confirm ' + property + ' for ' + target.name + '.');
        }
    }
    function isOnline(id) {
        return Boolean($.CGDisplayIsOnline(id));
    }
    function singleScreenBlackout(allowed) {
        var key = 'allowBlackOutOnSingleScreen';
        if (allowed !== undefined) lunar(['settings', 'set', key, String(allowed)]);
        var reply = JSON.parse(lunar(['settings', 'get', key, '--json']));
        var setting = reply.ok && Array.isArray(reply.settings) && reply.settings.find(function (entry) {
            return entry.key === key;
        });
        if (!setting || ['true', 'false'].indexOf(setting.value) < 0 ||
            (allowed !== undefined && setting.value !== String(allowed))) {
            throw new Error('Lunar did not confirm its single-screen BlackOut setting.');
        }
        return setting.value === 'true';
    }
    function setDisplayPower(target, off) {
        lunar(displayPowerArgs(target, off));
        var deadline = Date.now() + 10000;
        do {
            var entry = lunarDisplays().find(function (display) { return display.serial === target.serial; });
            if (displayPowerReached(target, entry, off, isOnline)) return entry;
            delay(0.1);
        } while (Date.now() < deadline);
        throw new Error('Lunar did not confirm the display state of ' + target.name + '. Try screenon to recover.');
    }
    function finishRestore(state, retryErrors) {
        if (state.token) {
            state.restoringPID = $.NSProcessInfo.processInfo.processIdentifier;
            writeJSON(statePath, state);
        }
        var pending = [];
        var errors = [];
        var targets = state.targets.slice().reverse();
        targets.filter(isNative).forEach(function (target) {
            try {
                if (!native('on', target)) pending.push(target);
            } catch (error) { pending.push(target); errors.push(String(error)); }
        });
        var lunarTargets = targets.filter(function (target) { return !isNative(target); });
        try {
            var entries = lunarTargets.length ? lunarDisplays() : [];
            lunarTargets.forEach(function (target) {
                var entry = entries.find(function (display) { return display.serial === target.serial; });
                if (!entry || (!entry.active && entry.blackout && target.method !== 'disconnect')) {
                    pending.push(target);
                    return;
                }
                try {
                    if (!displayPowerReached(target, entry, false, isOnline)) {
                        if (entry.unmanaged) setLunarProperty(target, 'unmanaged', false);
                        entry = setDisplayPower(target, false);
                    }
                    if (entry.unmanaged !== target.unmanaged) setLunarProperty(target, 'unmanaged', target.unmanaged);
                    if (entry.adaptivePaused !== target.adaptivePaused) {
                        setLunarProperty(target, 'adaptivePaused', target.adaptivePaused);
                    }
                } catch (error) {
                    pending.push(target);
                    errors.push(String(error));
                }
            });
        } catch (error) {
            pending = pending.concat(lunarTargets);
            errors.push(String(error));
        }
        if (state.nativeLunarTarget) {
            try {
                setLunarProperty(state.nativeLunarTarget, 'unmanaged', false);
                delete state.nativeLunarTarget;
            } catch (error) { errors.push(String(error)); }
        }
        if (state.resetSingleScreenBlackout) {
            try {
                singleScreenBlackout(false);
                delete state.resetSingleScreenBlackout;
            } catch (error) { errors.push(String(error)); }
        }
        if (pending.length || state.resetSingleScreenBlackout || state.nativeLunarTarget) {
            state.targets = pending;
            delete state.restoringPID;
            if (!retryErrors) state.armed = false;
            if (!errors.length) delete state.token;
            writeJSON(statePath, state);
        } else {
            remove(statePath);
        }
        if (errors.length) {
            writeJSON(dataDir + '/last-error.json', {time: new Date().toISOString(), errors: errors});
            throw new Error(errors.join(' '));
        }
        remove(dataDir + '/last-error.json');
        return {state: 'restored', autoRestore: false, pendingDisplays: pending.map(function (target) { return target.name; })};
    }
    function startWatcher(state) {
        var script = scriptPath();
        var task = $.NSTask.alloc.init;
        var supervisor = script.replace(/screen-control\.js$/, 'supervise.sh');
        if (!fm.fileExistsAtPath(supervisor)) throw new Error('Cannot find the temporary restore supervisor. Screen off was cancelled.');
        task.launchPath = '/bin/zsh';
        task.arguments = $([supervisor, script, state.token]);
        task.standardInput = $.NSFileHandle.fileHandleWithNullDevice;
        task.standardOutput = $.NSFileHandle.fileHandleWithNullDevice;
        task.standardError = $.NSFileHandle.fileHandleWithNullDevice;
        if (!task.launchAndReturnError(Ref())) throw new Error('Cannot start automatic restore. Screen off was cancelled.');
        var ready = dataDir + '/ready-' + state.token + '.json';
        var deadline = Date.now() + 3000;
        while (!fm.fileExistsAtPath(ready) && task.isRunning && Date.now() < deadline) delay(0.05);
        if (!fm.fileExistsAtPath(ready) || !task.isRunning) {
            if (task.isRunning) task.terminate;
            throw new Error('Automatic restore did not start. Screen off was cancelled.');
        }
        var readyState = readJSON(ready);
        if (!readyState || !Number.isInteger(readyState.pid) || readyState.parentPID !== task.processIdentifier) {
            task.terminate;
            throw new Error('Automatic restore returned an invalid supervisor. Screen off was cancelled.');
        }
        state.watcherPID = readyState.pid;
        state.supervisorPID = task.processIdentifier;
        remove(ready);
    }
    function recover(token) {
        return withLock(function () {
            var latest = readState();
            if (!latest || latest.token !== token) return {state: 'superseded'};
            return finishRestore(latest, false);
        }, false);
    }
    function watch(token, supervisorPID) {
        if (!/^[0-9A-F-]{36}$/i.test(token || '')) throw new Error('Invalid restore session.');
        var state = readState();
        if (!state || state.token !== token) return;
        if (!Number.isInteger(supervisorPID) || supervisorPID < 2 || $.getppid() !== supervisorPID) {
            throw new Error('The restore helper must run under its session supervisor.');
        }
        var ready = dataDir + '/ready-' + token + '.json';
        writeJSON(ready, {pid: $.NSProcessInfo.processInfo.processIdentifier, parentPID: supervisorPID});
        var deadline = Date.now() + 30000;
        var failures = 0;
        try {
            while (true) {
                state = readState();
                if (!state || state.token !== token) return;
                // The supervisor reaps a killed watcher. The watcher, in turn,
                // restores if the supervisor is killed, including SIGKILL.
                if ($.getppid() !== supervisorPID || $.kill(supervisorPID, 0) !== 0) return;
                if (state.restoringPID && $.kill(state.restoringPID, 0) !== 0) return;
                if (!state.armed) {
                    if (Date.now() > deadline || (state.setupPID && $.kill(state.setupPID, 0) !== 0)) return;
                } else if (inputCount() !== state.inputCount) {
                    try {
                        var restored = withLock(function () {
                            var latest = readState();
                            if (!latest || latest.token !== token) return true;
                            finishRestore(latest, true);
                            return true;
                        }, true);
                        if (restored) return;
                    } catch (error) {
                        // Keep a recoverable snapshot and report the error on disk.
                        // screenon can retry even if the helper exits unexpectedly.
                        writeJSON(dataDir + '/last-error.json', {time: new Date().toISOString(), errors: [String(error)]});
                        if (++failures >= 3) return;
                        delay(0.5);
                    }
                }
                delay(0.1);
            }
        } finally {
            remove(ready);
            // This also covers JS errors. Ownership is rechecked under the lock
            // so a late cleanup can never unpause Lunar for a newer session.
            recover(token);
        }
    }

    if (action === 'watch') { watch(argv[1], Number(argv[2])); return; }
    if (action === 'status') {
        var state = readState();
        return JSON.stringify({displays: snapshot(), autoRestore: alive(state)});
    }
    ensureDataDir();
    if (action === 'recover') {
        if (!/^[0-9A-F-]{36}$/i.test(argv[1] || '')) throw new Error('Invalid restore session.');
        return JSON.stringify(recover(argv[1]));
    }
    return JSON.stringify(withLock(function () {
        var saved = readState();
        if (action === 'toggle' && alive(saved)) action = 'on';
        if (action === 'on' && saved) return finishRestore(saved);
        if (saved && !alive(saved)) {
            finishRestore(saved);
            saved = readState();
        }
        var current = snapshot();
        if (action === 'toggle') action = current.some(function (target) { return target.blackout; }) ? 'on' : 'off';
        if (action === 'on') {
            return finishRestore({targets: current.filter(function (target) { return target.blackout; }).map(function (target) {
                if (isNative(target)) target.brightness = 0.5;
                return target;
            })});
        }
        if (alive(saved) && current.every(function (target) { return target.blackout; })) {
            return {state: 'off', autoRestore: true};
        }
        if (alive(saved)) {
            finishRestore(saved);
            saved = readState();
            current = snapshot();
        }
        if (!current.length) throw new Error('No connected displays were found.');
        // Lunar can clear the built-in BlackOut when the other displays disconnect.
        var targets = current.filter(function (target) { return !target.blackout; }).map(function (target) {
            if (!isNative(target)) target.method = target.builtin ? 'darken' : 'disconnect';
            return target;
        }).sort(function (a, b) { return Number(a.builtin) - Number(b.builtin); });
        if (!targets.length) return {state: 'off', autoRestore: false};
        if (targets.some(function (target) { return !isNative(target); })) lunar(['power', '--help']);

        // Let the triggering key release finish before recording wake input.
        var deadline = Date.now() + 2000;
        while (inputIdleTime() < 0.35) {
            if (Date.now() > deadline) throw new Error('Input is still active. Release the keys and try screenoff again.');
            delay(0.05);
        }
        var setupInput = inputCount();
        var pending = saved ? saved.targets : [];
        var restoreTargets = targets.map(function (target) {
            var prior = pending.find(function (entry) { return targetKey(entry) === targetKey(target); });
            return prior ? Object.assign({}, prior, {method: target.method}) : target;
        });
        pending.forEach(function (target) {
            if (!restoreTargets.some(function (entry) { return targetKey(entry) === targetKey(target); })) restoreTargets.push(target);
        });
        var nativeBacklight = targets.find(function (target) { return target.method === 'native-brightness'; });
        var managedPanel = lunarManagedPanel(nativeBacklight);
        var session = {token: ObjC.unwrap($.NSUUID.UUID.UUIDString), armed: false,
            setupPID: $.NSProcessInfo.processInfo.processIdentifier, targets: restoreTargets};
        writeJSON(statePath, session);
        try {
            startWatcher(session);
            writeJSON(statePath, session);
            targets.forEach(function (target) {
                if (isNative(target)) return;
                if (!target.adaptivePaused) setLunarProperty(target, 'adaptivePaused', true);
                if (target.unmanaged) setLunarProperty(target, 'unmanaged', false);
            });
            if (targets.some(function (target) { return target.method === 'darken'; }) && !singleScreenBlackout()) {
                session.resetSingleScreenBlackout = true;
                writeJSON(statePath, session);
                singleScreenBlackout(true);
            }
            if (managedPanel) {
                session.nativeLunarTarget = managedPanel;
                writeJSON(statePath, session);
                setLunarProperty(managedPanel, 'unmanaged', true);
            }
            if (inputCount() !== setupInput) throw new Error('Input occurred while preparing screen off. Try again after releasing the keys.');
            session.inputCount = setupInput;
            session.armed = true;
            writeJSON(statePath, session);
            targets.forEach(function (target) {
                if (!isNative(target)) { setDisplayPower(target, true); return; }
                if (!native('off', target)) throw new Error('macOS could not find ' + target.name + ' for screenoff.');
            });
        } catch (error) {
            try { finishRestore(session); }
            catch (restoreError) { throw new Error(error.message + ' ' + restoreError.message); }
            throw error;
        }
        return {state: 'off', autoRestore: true};
    }, false));
}
