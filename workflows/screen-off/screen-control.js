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
    if (helper !== path && exists(helper)) {
        return execute(helper, ['v1', '--remote'].concat(args), 'Lunar');
    }
    return execute(path, ['@', '--remote'].concat(args), 'Lunar');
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
    var statePath = dataDir + '/brightness.json';
    var betterDisplay = '/Applications/BetterDisplay.app/Contents/MacOS/BetterDisplay';
    if (!fm.fileExistsAtPath(betterDisplay)) {
        betterDisplay = ObjC.unwrap($.NSHomeDirectory()) + '/Applications/BetterDisplay.app/Contents/MacOS/BetterDisplay';
    }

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
        // Keep the restore point from the original built-in-only workflow,
        // including when the MacBook lid is currently closed.
        if (state && !state.version && Number.isFinite(state.brightness) && state.brightness > 0 && state.brightness <= 1) {
            return {version: 2, armed: false, targets: [{kind: 'native', displayID: state.displayID,
                name: 'Built-in Display', brightness: state.brightness, backlight: true}]};
        }
        if (!state || state.version !== 2 || !Array.isArray(state.targets)) return null;
        if (!state.targets.every(function (t) {
            return ['native', 'ddc'].indexOf(t.kind) >= 0 && Number.isFinite(t.brightness) &&
                t.brightness >= 0 && t.brightness <= 1 && typeof t.backlight === 'boolean' &&
                (t.kind === 'native' || (typeof t.uuid === 'string' && /^[0-9A-F-]{36}$/i.test(t.uuid)));
        })) return null;
        if (state.lunarTargets && (!Array.isArray(state.lunarTargets) ||
            typeof state.lunarPath !== 'string' || !state.lunarTargets.every(function (t) {
                return typeof t.serial === 'string' && t.serial.length > 0 &&
                    typeof t.adaptivePaused === 'boolean';
            }))) throw new Error('Saved Lunar restore state is invalid. Screen off was cancelled.');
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
        label = label || 'BetterDisplay';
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
    function bd(operation, selector, feature) {
        if (!fm.fileExistsAtPath(betterDisplay)) throw new Error('BetterDisplay is required for external display backlight control.');
        return command(betterDisplay, [operation, selector, feature]);
    }
    function connected() {
        return $.NSScreen.screens.js.map(function (screen) {
            var id = ObjC.unwrap(screen.deviceDescription.objectForKey('NSScreenNumber'));
            return {displayID: id, kind: $.CGDisplayIsBuiltin(id) ? 'native' : 'ddc', name: ObjC.unwrap(screen.localizedName)};
        });
    }
    function lunar(path, args) {
        return lunarCommand(path, args, function (candidate) { return fm.fileExistsAtPath(candidate); }, command);
    }
    function captureLunar(displays) {
        var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('fyi.lunar.Lunar');
        if (!apps.count) return {targets: []};
        var path = ObjC.unwrap(apps.objectAtIndex(0).executableURL.path);
        var data;
        try { data = JSON.parse(lunar(path, ['displays', '--json'])); }
        catch (error) { throw new Error('Cannot read Lunar state before screen off: ' + error); }
        var entries = Object.keys(data).map(function (key) { return data[key]; });
        var targets = entries.filter(function (entry) {
            return entry.active && displays.some(function (display) { return display.displayID === Number(entry.id); });
        }).map(function (entry) {
            if (typeof entry.serial !== 'string' || !entry.serial || typeof entry.adaptivePaused !== 'boolean') {
                throw new Error('Lunar did not return a restorable pause state. Screen off was cancelled.');
            }
            return {serial: entry.serial, name: entry.name, adaptivePaused: entry.adaptivePaused};
        });
        return {path: path, targets: targets};
    }
    function setLunarPause(path, target, paused) {
        // --all also restores the saved preference of a disconnected display.
        var text = lunar(path, ['displays', '--all', target.serial,
            'adaptivePaused', String(paused)]);
        var matches = text.match(/adaptivePaused:\s*(true|false)/g) || [];
        if (matches.length !== 1 || matches[0].replace(/\s/g, '') !== 'adaptivePaused:' + paused) {
            throw new Error('Cannot verify Lunar pause state for ' + target.name + '. Try screenon.');
        }
    }
    function pauseLunar(state) {
        (state.lunarTargets || []).forEach(function (target) {
            setLunarPause(state.lunarPath, target, true);
        });
    }
    function settleNativeBrightness(displays) {
        var native = displays.filter(function (display) { return display.kind === 'native'; });
        if (!native.length) return;
        var previous = native.map(function (display) { return nativeBrightness(display.displayID); });
        var stableSince = Date.now();
        var deadline = Date.now() + 10000;
        while (Date.now() - stableSince < 400) {
            if (Date.now() > deadline) throw new Error('Brightness is still changing after pausing Lunar. Screen off was cancelled.');
            delay(0.1);
            var current = native.map(function (display) { return nativeBrightness(display.displayID); });
            if (current.some(function (value, index) { return Math.abs(value - previous[index]) > 0.0001; })) stableSince = Date.now();
            previous = current;
        }
    }
    function identities() {
        var text = bd('get', '-type=Display', '-identifiers');
        try { return JSON.parse('[' + text + ']').filter(function (x) { return x.deviceType === 'Display'; }); }
        catch (_) { throw new Error('Cannot read external display identities from BetterDisplay.'); }
    }
    function nativeBrightness(id, value) {
        var helper = scriptPath().replace(/screen-control\.js$/, 'native-brightness.js');
        var args = ['-l', 'JavaScript', helper, String(id)];
        if (value !== undefined) args.push(String(value));
        var text = command('/usr/bin/osascript', args, 'macOS brightness service');
        var result;
        try { result = JSON.parse(text); }
        catch (_) { throw new Error('Cannot read the built-in display brightness.'); }
        if (!Number.isFinite(result) || result < 0 || result > 1) {
            throw new Error('Cannot read the built-in display brightness.');
        }
        if (value !== undefined && Math.abs(result - value) > 0.005) {
            throw new Error('The built-in brightness did not reach its target. Check other brightness apps.');
        }
        return result;
    }
    function snapshot() {
        var displays = connected();
        if (!displays.length) throw new Error('No connected displays were found.');
        var external = displays.some(function (x) { return x.kind === 'ddc'; }) ? identities() : [];
        return displays.map(function (display) {
            if (display.kind === 'native') {
                display.brightness = nativeBrightness(display.displayID);
                display.backlight = display.brightness > 0.0001;
            } else {
                var identity = external.find(function (x) { return Number(x.displayID) === display.displayID; });
                if (!identity || !identity.UUID) throw new Error('BetterDisplay cannot identify ' + display.name + '.');
                display.uuid = identity.UUID;
                var selector = '-UUID=' + display.uuid;
                display.brightness = Number(bd('get', selector, '-hardwareBrightness'));
                var light = bd('get', selector, '-hardwareBacklight');
                if (!Number.isFinite(display.brightness) || display.brightness < 0 || display.brightness > 1 || ['on', 'off'].indexOf(light) < 0) {
                    throw new Error(display.name + ' does not support readable hardware backlight control in BetterDisplay.');
                }
                display.backlight = light === 'on';
            }
            return display;
        });
    }
    function sameDisplay(a, b) {
        return a.kind === b.kind && (a.kind === 'native' || a.uuid === b.uuid);
    }
    function setDisplay(target, blank) {
        if (target.kind === 'native') {
            nativeBrightness(target.displayID, blank ? 0 : target.brightness);
        } else {
            var selector = '-UUID=' + target.uuid;
            if (!blank) bd('set', selector, '-hardwareBrightness=' + target.brightness);
            var light = !blank && target.backlight ? 'on' : 'off';
            bd('set', selector, '-hardwareBacklight=' + light);
            if (bd('get', selector, '-hardwareBacklight') !== light ||
                (!blank && Math.abs(Number(bd('get', selector, '-hardwareBrightness')) - target.brightness) > 0.005)) {
                throw new Error('Cannot verify the backlight state of ' + target.name + '. Try screenon.');
            }
        }
    }
    function finishRestore(state, retryErrors) {
        if (state.token) {
            // The watcher must also recover a manual screenon process killed
            // between restoring backlights and releasing the Lunar pause.
            state.restoringPID = $.NSProcessInfo.processInfo.processIdentifier;
            writeJSON(statePath, state);
        }
        var present = connected();
        var external = null;
        var pending = [];
        var lunarPending = [];
        var errors = [];
        state.targets.forEach(function (target) {
            try {
                var online;
                if (target.kind === 'native') {
                    online = present.find(function (x) { return x.kind === 'native'; });
                } else if (present.some(function (x) { return x.kind === 'ddc'; })) {
                    if (external === null) external = identities();
                    var identity = external.find(function (x) { return x.UUID === target.uuid; });
                    online = identity && present.find(function (x) { return x.displayID === Number(identity.displayID); });
                }
                if (!online) { pending.push(target); return; }
                target.displayID = online.displayID;
                setDisplay(target, false);
            } catch (error) { pending.push(target); errors.push(String(error)); }
        });
        // Always release our Lunar pause, including after a display write fails.
        // Restore each recorded boolean; a user-owned pause must remain paused.
        (state.lunarTargets || []).forEach(function (target) {
            try { setLunarPause(state.lunarPath, target, target.adaptivePaused); }
            catch (error) { lunarPending.push(target); errors.push(String(error)); }
        });
        if (pending.length || lunarPending.length) {
            var remaining = {version: 2, armed: false, targets: pending};
            if (lunarPending.length) {
                remaining.lunarPath = state.lunarPath;
                remaining.lunarTargets = lunarPending;
            }
            if (errors.length) {
                remaining.token = state.token;
                if (retryErrors) {
                    remaining.armed = true;
                    remaining.watcherPID = state.watcherPID;
                    remaining.supervisorPID = state.supervisorPID;
                    remaining.inputCount = state.inputCount;
                }
            }
            writeJSON(statePath, remaining);
        }
        else remove(statePath);
        if (errors.length) {
            writeJSON(dataDir + '/last-error.json', {time: new Date().toISOString(), errors: errors});
            throw new Error(errors.join(' '));
        }
        remove(dataDir + '/last-error.json');
        return {state: 'restored', autoRestore: false, pendingDisplays: pending.map(function (x) { return x.name; })};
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
        // Restoring saved targets must not depend on unrelated display support.
        if (action === 'on' && saved) return finishRestore(saved);
        // An interrupted session must give back its Lunar state before taking
        // another snapshot; otherwise true would overwrite the original false.
        if (saved && !alive(saved) && saved.lunarTargets && saved.lunarTargets.length) {
            finishRestore(saved);
            saved = readState();
        }
        var current = snapshot();
        if (action === 'toggle') action = current.some(function (x) { return !x.backlight; }) ? 'on' : 'off';
        if (action === 'on') {
            var fallback = current.filter(function (x) { return !x.backlight; });
            fallback.forEach(function (x) {
                x.backlight = true;
                if (x.kind === 'native' && x.brightness <= 0.0001) x.brightness = 0.5;
            });
            return finishRestore({targets: fallback});
        }
        if (alive(saved) && current.every(function (x) { return !x.backlight; })) {
            return {state: 'off', autoRestore: true};
        }
        if (alive(saved)) {
            // A repeated off after an external brightness change still ends the
            // old lease first, preserving its original Lunar pause snapshot.
            finishRestore(saved);
            saved = readState();
            current = snapshot();
        }
        var targets = current.map(function (target) {
            var prior = saved && saved.targets.find(function (x) { return sameDisplay(x, target); });
            return !target.backlight && prior ? prior : target;
        });
        if (saved) saved.targets.forEach(function (target) {
            if (!targets.some(function (x) { return sameDisplay(x, target); })) targets.push(target);
        });
        // Let the Return/hotkey release finish before capturing the baseline.
        // Continued typing cancels rather than silently swallowing wake input.
        var deadline = Date.now() + 2000;
        while (inputIdleTime() < 0.35) {
            if (Date.now() > deadline) throw new Error('Input is still active. Release the keys and try screenoff again.');
            delay(0.05);
        }
        var setupInput = inputCount();
        var lunar = captureLunar(current);
        var session = {version: 2, token: ObjC.unwrap($.NSUUID.UUID.UUIDString), armed: false,
            setupPID: $.NSProcessInfo.processInfo.processIdentifier, targets: targets};
        if (lunar.targets.length) {
            session.lunarPath = lunar.path;
            session.lunarTargets = lunar.targets;
        }
        // Write the original state and start crash recovery before changing
        // any Lunar preference or display. This is the rollback journal.
        writeJSON(statePath, session);
        try {
            startWatcher(session);
            writeJSON(statePath, session);
            pauseLunar(session);
            if (lunar.targets.length) settleNativeBrightness(current);
            if (inputCount() !== setupInput) throw new Error('Input occurred while preparing screen off. Try again after releasing the keys.');
            session.inputCount = inputCount();
            session.armed = true;
            writeJSON(statePath, session);
            current.forEach(function (target) { setDisplay(target, true); });
        } catch (error) {
            finishRestore(session);
            throw error;
        }
        return {state: 'off', autoRestore: true};
    }, false));
}
