ObjC.import('Foundation');

function run(argv) {
    var id = Number(argv[0]);
    var value = argv.length === 2 ? Number(argv[1]) : undefined;
    if (argv.length < 1 || argv.length > 2 || !Number.isInteger(id) || id < 1 || id > 4294967295 ||
        (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1))) {
        throw new Error('Invalid native brightness request.');
    }
    if (!$.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/DisplayServices.framework').load) {
        throw new Error('This macOS version cannot load the built-in backlight interface.');
    }
    ObjC.bindFunction('DisplayServicesGetBrightness', ['int', ['unsigned int', 'float *']]);
    ObjC.bindFunction('DisplayServicesSetBrightness', ['int', ['unsigned int', 'float']]);
    if (value !== undefined && $.DisplayServicesSetBrightness(id, value) !== 0) {
        throw new Error('Cannot change the built-in backlight. Use the brightness-up key to recover.');
    }
    var result = Ref();
    if ($.DisplayServicesGetBrightness(id, result) !== 0 || !Number.isFinite(result[0]) || result[0] < 0 || result[0] > 1) {
        throw new Error('Cannot read the built-in display brightness.');
    }
    return String(result[0]);
}
