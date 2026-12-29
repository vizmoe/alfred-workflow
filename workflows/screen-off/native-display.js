ObjC.import('Cocoa');
ObjC.import('CoreGraphics');

function fingerprint(id) {
    var fields = [$.CGDisplayVendorNumber(id), $.CGDisplayModelNumber(id),
        $.CGDisplaySerialNumber(id), $.CGDisplayUnitNumber(id)];
    if (fields[0] === 0 || fields.some(function (field) { return field === 4294967295; })) return '';
    return fields.join(':');
}

function screens() {
    return $.NSScreen.screens.js.map(function (screen) {
        var id = ObjC.unwrap(screen.deviceDescription.objectForKey('NSScreenNumber'));
        return {displayID: id, name: ObjC.unwrap(screen.localizedName), fingerprint: fingerprint(id),
            builtin: $.CGDisplayIsBuiltin(id) === 1};
    });
}

function loadFramework(name) {
    if (!$.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/' + name + '.framework').load) {
        throw new Error('macOS could not load ' + name + '.');
    }
}

function loadBacklight() {
    loadFramework('DisplayServices');
    ObjC.bindFunction('DisplayServicesGetBrightness', ['int', ['unsigned int', 'float *']]);
    ObjC.bindFunction('DisplayServicesSetBrightness', ['int', ['unsigned int', 'float']]);
    ObjC.bindFunction('DisplayServicesAmbientLightCompensationEnabled', ['int', ['unsigned int', 'bool *']]);
    ObjC.bindFunction('DisplayServicesEnableAmbientLightCompensation', ['int', ['unsigned int', 'bool']]);
}

function brightness(id) {
    var value = Ref();
    if ($.DisplayServicesGetBrightness(id, value) !== 0 || !Number.isFinite(value[0]) || value[0] < 0 || value[0] > 1) {
        throw new Error('Cannot read the built-in display brightness.');
    }
    return value[0];
}

function automaticBrightness(id) {
    var enabled = Ref();
    return $.DisplayServicesAmbientLightCompensationEnabled(id, enabled) === 0 ? Boolean(enabled[0]) : null;
}

function setAutomaticBrightness(id, enabled) {
    if ($.DisplayServicesEnableAmbientLightCompensation(id, enabled) !== 0 || automaticBrightness(id) !== enabled) {
        throw new Error('Cannot change the built-in display’s automatic brightness setting.');
    }
}

function waitFor(check, message) {
    var deadline = Date.now() + 3500;
    while (!check()) {
        if (Date.now() > deadline) throw new Error(message);
        delay(0.05);
    }
}

function setConnection(id, enabled) {
    loadFramework('SkyLight');
    ObjC.bindFunction('SLSConfigureDisplayEnabled', ['int', ['void *', 'unsigned int', 'bool']]);
    var config = Ref();
    if ($.CGBeginDisplayConfiguration(config) !== 0) throw new Error('Cannot begin a macOS display configuration.');
    if ($.SLSConfigureDisplayEnabled(config[0], id, enabled) !== 0) {
        $.CGCancelDisplayConfiguration(config[0]);
        throw new Error('macOS refused the display connection change.');
    }
    if ($.CGCompleteDisplayConfiguration(config[0], $.kCGConfigureForSession) !== 0) {
        throw new Error('macOS could not apply the display connection change.');
    }
}

function run(argv) {
    var connected = screens();
    if (argv[0] === 'list') return JSON.stringify(connected);
    if (['read', 'off', 'on'].indexOf(argv[0]) < 0) throw new Error('Unknown native display action.');

    var target = JSON.parse(argv[1]);
    if (!target || !/^[0-9]+:[0-9]+:[0-9]+:[0-9]+$/.test(target.fingerprint) ||
        !Number.isInteger(target.displayID) || target.displayID <= 0 || target.displayID >= 4294967295) {
        throw new Error('Invalid macOS display identity.');
    }
    var off = argv[0] === 'off';
    var matches = connected.filter(function (screen) { return screen.fingerprint === target.fingerprint; });
    var live = matches.find(function (screen) { return screen.displayID === target.displayID; }) ||
        (matches.length === 1 ? matches[0] : null);
    if (target.method === 'native-brightness' || argv[0] === 'read') {
        if (!live || !live.builtin) return 'false';
        var id = live.displayID;
        loadBacklight();
        if (argv[0] === 'read') return JSON.stringify({brightness: brightness(id), automaticBrightness: automaticBrightness(id)});
        var level = off ? 0 : target.brightness;
        if (!Number.isFinite(level) || level < 0 || level > 1) throw new Error('Invalid built-in brightness.');
        if (off && automaticBrightness(id) === true) setAutomaticBrightness(id, false);
        if ($.DisplayServicesSetBrightness(id, level) !== 0) throw new Error('Cannot change the built-in display brightness.');
        waitFor(function () { return Math.abs(brightness(id) - level) < 0.005; }, 'The built-in brightness did not reach its target.');
        if (!off && typeof target.automaticBrightness === 'boolean' && automaticBrightness(id) !== target.automaticBrightness) {
            setAutomaticBrightness(id, target.automaticBrightness);
        }
        return 'true';
    }

    if (!off && live) return 'true';
    var display = live ? live.displayID : target.displayID;
    var known = fingerprint(display);
    var recoverUnlisted = !off && target.recoverUnlisted === true && !known && $.CGDisplayIsOnline(display) !== 1;
    if (known !== target.fingerprint && !recoverUnlisted) return 'false';
    var hasBuiltinAnchor = connected.some(function (screen) {
        return screen.builtin && screen.displayID !== display && $.CGDisplayIsActive(screen.displayID) === 1;
    });
    var hasRecoveryDisplay = Number.isInteger(target.recoveryDisplayID) && target.recoveryDisplayID !== display &&
        $.CGDisplayIsActive(target.recoveryDisplayID) === 1;
    if (off && !hasBuiltinAnchor && !hasRecoveryDisplay) {
        throw new Error('The temporary recovery display is unavailable.');
    }
    if (($.CGDisplayIsOnline(display) === 1) !== !off) setConnection(display, !off);
    waitFor(function () { return ($.CGDisplayIsOnline(display) === 1) === !off; }, 'macOS did not confirm the display connection change.');
    return JSON.stringify(off || fingerprint(display) === target.fingerprint);
}
