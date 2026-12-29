ObjC.import('Cocoa');
ObjC.import('CoreGraphics');
ObjC.import('Security');

// Only aggregate hardware activity is observed. No key contents, event taps,
// idle resets, power assertions, or authentication settings are involved.
ObjC.bindFunction('CGEventSourceCounterForEventType', ['unsigned int', ['int', 'unsigned int']]);
ObjC.bindFunction('CGEventSourceSecondsSinceLastEventType', ['double', ['int', 'unsigned int']]);
ObjC.bindFunction('open', ['int', ['char *', 'int']]);
ObjC.bindFunction('flock', ['int', ['int', 'int']]);
ObjC.bindFunction('close', ['int', ['int']]);
ObjC.bindFunction('kill', ['int', ['int', 'int']]);
ObjC.bindFunction('getppid', ['int', []]);
ObjC.bindFunction('SessionGetInfo', ['int', ['unsigned int', 'unsigned int *', 'unsigned int *']]);
ObjC.bindFunction('dispatch_get_global_queue', ['id', ['long', 'unsigned long']]);

function validTarget(target) {
    return target && /^[0-9]+:[0-9]+:[0-9]+:[0-9]+$/.test(target.fingerprint) &&
        Number.isInteger(target.displayID) && target.displayID > 0 && target.displayID < 4294967295 &&
        (target.method === 'native-disconnect' || (target.method === 'native-brightness' &&
            target.builtin === true && Number.isFinite(target.brightness) && target.brightness >= 0 && target.brightness <= 1 &&
            (target.automaticBrightness === undefined || target.automaticBrightness === null || typeof target.automaticBrightness === 'boolean')));
}

function validLunarTarget(target) {
    return Boolean(target && typeof target.serial === 'string' && target.serial.length > 0 &&
        typeof target.name === 'string' && target.name.length > 0);
}

function lunarCommand(path, args, exists, execute) {
    var helper = path.replace(/\/MacOS\/[^/]+$/, '/Helpers/lunarCLI');
    if (helper !== path && exists(helper)) return execute(helper, ['v1', '--remote'].concat(args), 'Lunar');
    return execute(path, ['@', '--remote'].concat(args), 'Lunar');
}

function planSessionTargets(screens, readBacklight) {
    if (!screens.length || screens.some(function (display) { return !display.fingerprint; })) {
        throw new Error('macOS could not identify the connected displays.');
    }
    var targets = [];
    screens.forEach(function (display) {
        if (!display.builtin) {
            targets.push(Object.assign({}, display, {method: 'native-disconnect'}));
            return;
        }
        var backlight = readBacklight(display);
        if (!backlight || !Number.isFinite(backlight.brightness)) {
            throw new Error('The built-in display is unavailable.');
        }
        if (backlight.brightness >= 0.0001) {
            targets.push(Object.assign({}, display, backlight, {method: 'native-brightness'}));
        }
    });
    // Disconnect external outputs before dimming the built-in panel so layout changes cannot relight it.
    targets.sort(function (a, b) { return Number(a.builtin) - Number(b.builtin); });
    return {
        targets: targets,
        needsRecoveryDisplay: !screens.some(function (display) { return display.builtin; }),
    };
}

function isSessionOff(currentScreens, readBacklight) {
    return currentScreens.every(function (screen) {
        if (!screen.builtin) return false;
        var backlight = readBacklight(screen);
        return Boolean(backlight && backlight.brightness < 0.0001);
    });
}

function createRecoveryDisplay() {
    var main = $.CGMainDisplayID();
    var width = $.CGDisplayPixelsWide(main);
    var height = $.CGDisplayPixelsHigh(main);
    var descriptor = $.CGVirtualDisplayDescriptor.alloc.init;
    descriptor.name = 'Screen Off Recovery';
    descriptor.vendorID = 0x7176;
    descriptor.productID = 1;
    descriptor.serialNum = 4881;
    descriptor.maxPixelsWide = width;
    descriptor.maxPixelsHigh = height;
    descriptor.sizeInMillimeters = $.CGSizeMake(width / 4, height / 4);
    descriptor.queue = $.dispatch_get_global_queue(0, 0);
    var display = $.CGVirtualDisplay.alloc.initWithDescriptor(descriptor);
    if (display.isNil()) throw new Error('macOS could not create the temporary recovery display.');
    var settings = $.CGVirtualDisplaySettings.alloc.init;
    settings.modes = $([$.CGVirtualDisplayMode.alloc.initWithWidthHeightRefreshRate(width, height, 60)]);
    if (!display.applySettings(settings)) throw new Error('macOS could not configure the temporary recovery display.');
    var deadline = Date.now() + 2000;
    while ($.CGDisplayIsActive(display.displayID) !== 1) {
        if (Date.now() > deadline) throw new Error('The temporary recovery display did not become active.');
        delay(0.05);
    }
    return display;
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
        if (!state || !Array.isArray(state.targets) || !state.targets.every(validTarget) ||
            (state.deferredTargets && (!Array.isArray(state.deferredTargets) || !state.deferredTargets.every(validTarget))) ||
            (state.nativeLunarTarget && !validLunarTarget(state.nativeLunarTarget)) ||
            state.resetSingleScreenBlackout) {
            throw new Error('Finish restoring the saved display state with the previous workflow before upgrading.');
        }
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
    function readBacklight(screen) {
        return native('read', screen);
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
    function lunarManagedPanel(target) {
        if (!target || !runningLunar()) return null;
        var entries;
        try {
            entries = Object.values(JSON.parse(lunar(['displays', 'builtin', '--json'])));
        } catch (error) {
            throw new Error('Cannot read Lunar display state: ' + error);
        }
        var entry = entries.find(function (display) { return display.active && Number(display.id) === target.displayID; });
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
    function snapshot(recoveryDisplayID) {
        return native('list').filter(function (screen) { return screen.displayID !== recoveryDisplayID; });
    }
    function windowSession() {
        var session = Ref();
        var attributes = Ref();
        if ($.SessionGetInfo(4294967295, session, attributes) !== 0 || !Number.isInteger(session[0])) {
            throw new Error('Cannot identify the macOS login session.');
        }
        return command('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], 'macOS session') + ':' + session[0];
    }
    function finishRestore(state, retryErrors, continueWithDeferred) {
        if (state.token) {
            state.restoringPID = $.NSProcessInfo.processInfo.processIdentifier;
            writeJSON(statePath, state);
        }
        var pending = [];
        var errors = [];
        var recoverUnlisted = false;
        if (state.recoveryDisplayID && $.CGDisplayIsActive(state.recoveryDisplayID) !== 1) {
            // An automatic headless display can hide the original IDs when the watcher dies.
            try { recoverUnlisted = state.windowSession === windowSession(); }
            catch (_) { /* Display fingerprint recovery is still available. */ }
        }
        state.targets.slice().reverse().forEach(function (target) {
            try {
                var restoreTarget = Object.assign({}, target, {recoverUnlisted: recoverUnlisted && target.disconnectRequested === true});
                if (!native('on', restoreTarget)) pending.push(target);
            } catch (error) { pending.push(target); errors.push(target.name + ': ' + String(error)); }
        });
        var orderedPending = pending.slice().reverse();
        var deferred = state.deferredTargets || [];
        var pendingLunar = state.nativeLunarTarget || null;
        var builtinPending = orderedPending.some(function (target) { return target.method === 'native-brightness'; });
        if (pendingLunar && !builtinPending && runningLunar()) {
            try {
                setLunarProperty(pendingLunar, 'unmanaged', false);
                pendingLunar = null;
            } catch (error) { errors.push(String(error)); }
        }
        if ((orderedPending.length || (pendingLunar && errors.length)) && (retryErrors || state.recoveryDisplayID)) {
            state.targets = orderedPending;
            if (pendingLunar) state.nativeLunarTarget = pendingLunar;
            else delete state.nativeLunarTarget;
            delete state.restoringPID;
            if (!retryErrors) state.armed = false;
            writeJSON(statePath, state);
        } else if (orderedPending.length || deferred.length || pendingLunar) {
            var remaining = {armed: false, targets: orderedPending.concat(deferred)};
            if (pendingLunar) remaining.nativeLunarTarget = pendingLunar;
            writeJSON(statePath, remaining);
        } else {
            remove(statePath);
        }
        if (errors.length) {
            writeJSON(dataDir + '/last-error.json', {time: new Date().toISOString(), errors: errors});
            if (!continueWithDeferred) throw new Error(errors.join(' '));
        } else {
            remove(dataDir + '/last-error.json');
        }
        return {state: 'restored', autoRestore: false, pendingDisplays: orderedPending.concat(deferred).map(function (target) {
            return target.name;
        })};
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
        var deadline = Date.now() + 5000;
        while (!fm.fileExistsAtPath(ready) && task.isRunning && Date.now() < deadline) delay(0.05);
        if (!fm.fileExistsAtPath(ready) || !task.isRunning) {
            if (task.isRunning) task.terminate;
            throw new Error('Automatic restore did not start. Screen off was cancelled.');
        }
        var readyState = readJSON(ready);
        var validRecovery = !state.needsRecoveryDisplay ||
            (Number.isInteger(readyState && readyState.recoveryDisplayID) && $.CGDisplayIsActive(readyState.recoveryDisplayID) === 1);
        if (!readyState || !Number.isInteger(readyState.pid) || readyState.parentPID !== task.processIdentifier || !validRecovery) {
            task.terminate;
            throw new Error('Automatic restore returned an invalid supervisor. Screen off was cancelled.');
        }
        state.watcherPID = readyState.pid;
        state.supervisorPID = task.processIdentifier;
        if (state.needsRecoveryDisplay) state.recoveryDisplayID = readyState.recoveryDisplayID;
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
        var recoveryDisplay = state.needsRecoveryDisplay ? createRecoveryDisplay() : null;
        var ready = dataDir + '/ready-' + token + '.json';
        var readyPayload = {pid: $.NSProcessInfo.processInfo.processIdentifier, parentPID: supervisorPID};
        if (recoveryDisplay) readyPayload.recoveryDisplayID = recoveryDisplay.displayID;
        writeJSON(ready, readyPayload);
        var deadline = Date.now() + 30000;
        var failures = 0;
        try {
            while (true) {
                state = readState();
                if (!state || state.token !== token) return;
                // The supervisor reaps a killed watcher. The watcher, in turn,
                // restores if the supervisor is killed, including SIGKILL.
                if ($.getppid() !== supervisorPID || $.kill(supervisorPID, 0) !== 0 ||
                    (recoveryDisplay && $.CGDisplayIsActive(recoveryDisplay.displayID) !== 1)) return;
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
            recover(token);
        }
    }

    if (action === 'watch') { watch(argv[1], Number(argv[2])); return; }
    if (action === 'status') {
        var state = readState();
        return JSON.stringify({displays: snapshot(state && state.recoveryDisplayID), autoRestore: alive(state)});
    }
    ensureDataDir();
    if (action === 'recover') {
        if (!/^[0-9A-F-]{36}$/i.test(argv[1] || '')) throw new Error('Invalid restore session.');
        return JSON.stringify(recover(argv[1]));
    }
    return JSON.stringify(withLock(function () {
        var saved = readState();
        var previousRecoveryDisplay = saved && saved.recoveryDisplayID;
        if (action === 'toggle' && alive(saved)) action = 'on';
        if (action === 'on' && saved) {
            var restored = finishRestore(saved);
            var darkPanel = snapshot().find(function (display) { return display.builtin && display.fingerprint; });
            var darkBacklight = darkPanel && readBacklight(darkPanel);
            if (darkBacklight && darkBacklight.brightness < 0.0001) {
                native('on', Object.assign(darkPanel, darkBacklight, {method: 'native-brightness', brightness: 0.5}));
            }
            return restored;
        }
        if (alive(saved) && isSessionOff(snapshot(previousRecoveryDisplay), readBacklight)) {
            return {state: 'off', autoRestore: true};
        }
        if (saved) {
            if (!saved.armed && !saved.recoveryDisplayID) {
                var connected = snapshot();
                var waiting = saved.targets.concat(saved.deferredTargets || []);
                function attached(target) {
                    return connected.some(function (display) { return display.fingerprint === target.fingerprint; });
                }
                saved = {
                    targets: waiting.filter(attached),
                    deferredTargets: waiting.filter(function (target) { return !attached(target); }),
                    nativeLunarTarget: saved.nativeLunarTarget,
                };
            }
            finishRestore(saved, false, true);
            saved = readState();
        }

        var current = snapshot(previousRecoveryDisplay);
        if (action === 'toggle' || action === 'on') {
            var panel = current.find(function (display) { return display.builtin && display.fingerprint; });
            var backlight = panel && readBacklight(panel);
            if (action === 'on' || (backlight && backlight.brightness < 0.0001)) {
                if (backlight && backlight.brightness < 0.0001) {
                    native('on', Object.assign(panel, backlight, {method: 'native-brightness', brightness: 0.5}));
                }
                return {state: 'restored', autoRestore: false};
            }
        }
        var plan = planSessionTargets(current, readBacklight);
        if (!plan.targets.length) return {state: 'off', autoRestore: false};

        var deadline = Date.now() + 2000;
        while (inputIdleTime() < 0.35) {
            if (Date.now() > deadline) throw new Error('Input is still active. Release the keys and try screenoff again.');
            delay(0.05);
        }
        var setupInput = inputCount();
        var nativeBacklight = plan.targets.find(function (target) { return target.method === 'native-brightness'; });
        var managedPanel = lunarManagedPanel(nativeBacklight);
        var deferred = saved ? saved.targets.concat(saved.deferredTargets || []) : [];
        var session = {
            token: ObjC.unwrap($.NSUUID.UUID.UUIDString),
            armed: false,
            needsRecoveryDisplay: plan.needsRecoveryDisplay,
            windowSession: windowSession(),
            setupPID: $.NSProcessInfo.processInfo.processIdentifier,
            targets: plan.targets,
            deferredTargets: deferred,
        };
        if (saved && saved.nativeLunarTarget) session.nativeLunarTarget = saved.nativeLunarTarget;
        writeJSON(statePath, session);
        try {
            startWatcher(session);
            writeJSON(statePath, session);
            if (managedPanel) {
                session.nativeLunarTarget = managedPanel;
                writeJSON(statePath, session);
                setLunarProperty(managedPanel, 'unmanaged', true);
            }
            if (inputCount() !== setupInput) throw new Error('Input occurred while preparing screen off. Try again after releasing the keys.');
            session.inputCount = setupInput;
            session.armed = true;
            plan.targets.forEach(function (target) {
                if (target.method === 'native-disconnect') target.disconnectRequested = true;
                writeJSON(statePath, session);
                var offTarget = target.method === 'native-disconnect' && session.recoveryDisplayID
                    ? Object.assign({}, target, {recoveryDisplayID: session.recoveryDisplayID})
                    : target;
                if (!native('off', offTarget)) {
                    throw new Error('macOS could not find ' + target.name + ' for screenoff.');
                }
            });
            if (!isSessionOff(snapshot(session.recoveryDisplayID), readBacklight)) {
                throw new Error('A display is still on. Screen off was cancelled.');
            }
        } catch (error) {
            try { finishRestore(session); }
            catch (restoreError) { throw new Error(error.message + ' ' + restoreError.message); }
            throw error;
        }
        return {state: 'off', autoRestore: true};
    }, false));
}
