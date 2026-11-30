ObjC.import('Foundation');

// macOS JavaScript for Automation: no additional runtime is required.
var environment = ObjC.deepUnwrap($.NSProcessInfo.processInfo.environment);
var windowFormat = '%{window-id} %{workspace} %{app-name} %{window-layout} %{window-is-fullscreen} %{workspace-root-container-layout}';
var workspaceFormat = '%{workspace} %{workspace-root-container-layout}';
var layouts = [
    {layout: 'h_tiles', title: 'Horizontal Tiles (h_tiles)', words: 'layout tile columns side by side', detail: 'Arrange windows side-by-side'},
    {layout: 'v_tiles', title: 'Vertical Tiles (v_tiles)', words: 'layout tile rows top bottom', detail: 'Arrange windows top-to-bottom'},
    {layout: 'h_accordion', title: 'Horizontal Accordion (h_accordion)', words: 'layout stack', detail: 'Use a horizontal accordion'},
    {layout: 'v_accordion', title: 'Vertical Accordion (v_accordion)', words: 'layout stack', detail: 'Use a vertical accordion'}
];
var actions = [];
['workspace', 'container'].forEach(function (scope) {
    layouts.forEach(function (layout) {
        actions.push(Object.assign({}, layout, {
            id: scope + ' ' + layout.layout, scope: scope, kind: 'container-layout',
            detail: layout.detail + (scope === 'workspace' ? ' at the workspace root' : ' in the focused window’s parent container')
        }));
    });
});
actions.push(
    {id: 'workspace flatten-workspace-tree', title: 'Flatten Workspace Tree', scope: 'workspace', kind: 'flatten', words: 'flatten reset nested containers', detail: 'Remove nested tiling groups from this workspace'},
    {id: 'container floating', title: 'Make Window Floating', scope: 'container', kind: 'window-layout', layout: 'floating', words: 'float window detach', detail: 'Exit AeroSpace fullscreen and float this window'},
    {id: 'container tiling', title: 'Make Window Tiling', scope: 'container', kind: 'window-layout', layout: 'tiling', words: 'tile window tiled attach', detail: 'Exit AeroSpace fullscreen and tile this window'},
    {id: 'container fullscreen on', title: 'Enter Window Fullscreen', scope: 'container', fullscreen: 'on', words: 'full screen window maximize', detail: 'Enter AeroSpace fullscreen in the current workspace'},
    {id: 'container fullscreen off', title: 'Exit Window Fullscreen', scope: 'container', fullscreen: 'off', words: 'full screen window restore unmaximize', detail: 'Restore this window from AeroSpace fullscreen'}
);

function fail(message) { throw new Error(message); }

function executable() {
    var configured = String(environment.aerospace_path || '').trim();
    var home = ObjC.unwrap($.NSHomeDirectory());
    if (configured.indexOf('~/') === 0) configured = home + configured.slice(1);
    var candidates = configured ? [configured] : ['/opt/homebrew/bin/aerospace', '/usr/local/bin/aerospace'];
    if (!configured) {
        String(environment.PATH || '').split(':').forEach(function (directory) {
            if (directory.charAt(0) === '/') candidates.push(directory + '/aerospace');
        });
    }
    for (var i = 0; i < candidates.length; i++) {
        if ($.NSFileManager.defaultManager.isExecutableFileAtPath(candidates[i])) return candidates[i];
    }
    fail(configured ? 'The configured AeroSpace executable was not found. Check AeroSpace CLI Path in Workflow Configuration.' : 'AeroSpace CLI was not found. Install AeroSpace or set AeroSpace CLI Path in Workflow Configuration.');
}

function decode(data) {
    return ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)) || '';
}

var serverStartAttempted = false;

function isServerStopped(error) {
    var text = String((error && error.message) || error || '');
    return /can't connect to aerospace server|is aerospace\.app running|server is not running|connection refused|socket is not connected/i.test(text);
}

function runProcess(binary, args, timeoutMs) {
    // NSTask passes arguments directly, including workspace names containing quotes.
    var task = $.NSTask.alloc.init;
    var stdout = $.NSPipe.pipe;
    var stderr = $.NSPipe.pipe;
    task.launchPath = binary;
    task.arguments = args;
    task.standardOutput = stdout;
    task.standardError = stderr;
    task.standardInput = $.NSFileHandle.fileHandleWithNullDevice;
    // Explicit targets must not inherit a different AeroSpace callback context.
    var childEnvironment = Object.assign({}, environment);
    delete childEnvironment.AEROSPACE_WINDOW_ID;
    delete childEnvironment.AEROSPACE_WORKSPACE;
    task.environment = childEnvironment;
    task.launch;
    var deadline = Date.now() + (timeoutMs || 4000);
    while (task.running) {
        if (Date.now() > deadline) {
            task.terminate;
            fail('AeroSpace did not respond. Check that AeroSpace is running and has Accessibility access.');
        }
        $.NSThread.sleepForTimeInterval(0.01);
    }
    var output = decode(stdout.fileHandleForReading.readDataToEndOfFile).trim();
    var error = decode(stderr.fileHandleForReading.readDataToEndOfFile).trim();
    if (task.terminationStatus !== 0) {
        var failure = new Error(error || output || 'AeroSpace command failed. Check that AeroSpace is running and has Accessibility access.');
        failure.exitCode = task.terminationStatus;
        throw failure;
    }
    return output;
}

function startServer(binary) {
    var configured = String(environment.aerospace_app || '').trim();
    var home = ObjC.unwrap($.NSHomeDirectory());
    if (configured.indexOf('~/') === 0) configured = home + configured.slice(1);
    if (configured) {
        if (configured.slice(-4) === '.app') {
            if (!$.NSFileManager.defaultManager.fileExistsAtPath(configured)) return false;
            runProcess('/usr/bin/open', ['-g', '-a', configured], 2000);
            return true;
        }
        if (!$.NSFileManager.defaultManager.isExecutableFileAtPath(configured)) return false;
        runProcess(configured, [], 2000);
        return true;
    }
    var resolved = ObjC.unwrap($.NSURL.fileURLWithPath(binary).URLByResolvingSymlinksInPath.path) || binary;
    var candidates = ['/Applications/AeroSpace.app', home + '/Applications/AeroSpace.app'];
    var fromBinary = resolved.replace(/\/bin\/aerospace$/, '/AeroSpace.app');
    if (fromBinary !== resolved) candidates.unshift(fromBinary);
    var fromBundle = resolved.replace(/\/Contents\/MacOS\/[^\/]+$/, '');
    if (fromBundle !== resolved) candidates.unshift(fromBundle);
    for (var i = 0; i < candidates.length; i++) {
        if ($.NSFileManager.defaultManager.fileExistsAtPath(candidates[i])) {
            runProcess('/usr/bin/open', ['-g', '-a', candidates[i]], 2000);
            return true;
        }
    }
    return false;
}

function ensureServer(binary, initialError) {
    if (serverStartAttempted) throw initialError;
    serverStartAttempted = true;
    try {
        if (!startServer(binary)) throw initialError;
    } catch (error) {
        throw initialError;
    }
    var deadline = Date.now() + 3500;
    var probe = ['list-workspaces', '--focused', '--format', workspaceFormat, '--json'];
    var previous = null;
    while (Date.now() < deadline) {
        $.NSThread.sleepForTimeInterval(previous === null ? 0.05 : 0.12);
        try {
            var current = runProcess(binary, probe, Math.min(1000, Math.max(100, deadline - Date.now())));
            if (previous !== null && current === previous) return;
            previous = current;
        } catch (error) {
            if (!isServerStopped(error)) throw error;
            previous = null;
        }
    }
    if (previous !== null) return;
    throw initialError;
}

function command(binary, args) {
    try {
        return runProcess(binary, args, 4000);
    } catch (error) {
        if (!isServerStopped(error)) throw error;
        ensureServer(binary, error);
        return runProcess(binary, args, 4000);
    }
}

function rows(binary, args) {
    var value = JSON.parse(command(binary, args));
    if (!Array.isArray(value)) fail('AeroSpace returned an unexpected response. Check the installed AeroSpace version.');
    return value;
}

function context(binary, scope) {
    var workspaces = rows(binary, ['list-workspaces', '--focused', '--format', workspaceFormat, '--json']);
    if (!workspaces.length) fail('No focused workspace is available. Focus a workspace and try again.');
    var workspace = workspaces[0];
    if (scope === 'workspace') return {workspace: workspace.workspace, rootLayout: workspace['workspace-root-container-layout'], window: null};
    var windows;
    try {
        windows = rows(binary, ['list-windows', '--focused', '--format', windowFormat, '--json']);
    } catch (error) {
        // AeroSpace 0.21.3 returns exit 1, not an empty array, on empty workspaces.
        if (error.exitCode !== 1 || error.message !== 'No window is focused') throw error;
        windows = [];
    }
    var window = windows.length ? windows[0] : null;
    // Do not pair a stale focused window with an empty or newly focused workspace.
    if (window && window.workspace !== workspace.workspace) window = null;
    return {workspace: workspace.workspace, rootLayout: workspace['workspace-root-container-layout'], window: window};
}

function findAction(id) {
    for (var i = 0; i < actions.length; i++) if (actions[i].id === id) return actions[i];
    fail('Unknown action. Open the workflow with its keyword and choose an action.');
}

function label(layout) {
    return {h_tiles: 'Tiles / Horizontal', v_tiles: 'Tiles / Vertical', h_accordion: 'Accordion / Horizontal', v_accordion: 'Accordion / Vertical', floating: 'Floating'}[layout] || layout || 'Unknown';
}

function payload(action, state) {
    var result = {action: action.id, workspace: state.workspace};
    if (action.scope === 'container' && state.window) {
        result.windowId = state.window['window-id'];
        result.app = state.window['app-name'];
    }
    return result;
}

function filter(query) {
    var tokens = String(query || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    var scope = tokens.shift() || '';
    if (scope !== 'workspace' && scope !== 'container') {
        var choices = ['workspace', 'container'].filter(function (value) { return value.indexOf(scope) === 0 && !tokens.length; }).map(function (value) {
            return {
                title: value === 'workspace' ? 'Workspace' : 'Container / Window',
                subtitle: value === 'workspace' ? 'Set one of four workspace layouts or flatten the workspace tree' : 'Set the focused container layout or the focused window mode',
                valid: false, autocomplete: value + ' ', icon: {path: 'icon.png'}
            };
        });
        if (!choices.length) choices.push({title: 'Choose a Command Scope', subtitle: 'Start with workspace or container, followed by a command.', valid: false, icon: {path: 'icon.png'}});
        return JSON.stringify({items: choices, skipknowledge: true, strictmods: true, iconresize: 'fit'});
    }
    var state = context(executable(), scope);
    var terms = tokens;
    var items = actions.filter(function (action) {
        if (action.scope !== scope) return false;
        var words = [action.id, action.title, action.words].join(' ').toLowerCase().split(/[\s()\/]+/);
        return terms.every(function (term) { return words.some(function (word) { return word.indexOf(term) === 0; }); });
    }).map(function (action) {
        var valid = action.scope === 'workspace' || !!state.window;
        var unavailable = 'No focused window. Focus a window and reopen this workflow.';
        var target = 'Workspace ' + state.workspace;
        var current = '';
        if (action.scope === 'workspace') {
            target += ' · ' + label(state.rootLayout);
            if (action.layout === state.rootLayout) current = ' (Current)';
        } else if (state.window) {
            var window = state.window;
            target = window['app-name'] + ' · Workspace ' + state.workspace;
            target += window['window-is-fullscreen'] ? ' · Fullscreen' : ' · ' + label(window['window-layout']);
            if (action.kind === 'container-layout' && window['window-layout'] === 'floating') {
                valid = false;
                unavailable = 'This window is floating. Choose Tiling before changing its parent container layout.';
            }
            if ((action.kind === 'container-layout' && action.layout === window['window-layout']) ||
                (action.layout === 'floating' && window['window-layout'] === 'floating' && !window['window-is-fullscreen']) ||
                (action.layout === 'tiling' && window['window-layout'] !== 'floating' && !window['window-is-fullscreen']) ||
                (action.fullscreen === 'on' && window['window-is-fullscreen']) ||
                (action.fullscreen === 'off' && !window['window-is-fullscreen'])) current = ' (Current)';
        }
        var icon = action.layout || (action.fullscreen !== undefined ? 'fullscreen_' + action.fullscreen : action.kind);
        return {
            uid: action.id,
            title: action.title + current,
            subtitle: valid ? target + ' — ' + action.detail : unavailable,
            arg: JSON.stringify(payload(action, state)),
            valid: valid,
            autocomplete: action.id,
            icon: {path: 'icons/' + icon + '.png'},
            text: {copy: action.title + ' — ' + target},
            quicklookurl: 'https://nikitabobko.github.io/AeroSpace/commands#' + (action.kind === 'flatten' ? 'flatten-workspace-tree' : action.fullscreen !== undefined ? 'fullscreen' : 'layout')
        };
    });
    if (!items.length) items.push({title: 'No Matching Commands', subtitle: scope === 'workspace' ? 'Choose h_tiles, v_tiles, h_accordion, v_accordion, or flatten-workspace-tree.' : 'Choose a layout, floating, tiling, fullscreen on, or fullscreen off.', valid: false, icon: {path: 'icon.png'}});
    return JSON.stringify({items: items, skipknowledge: true, strictmods: true, iconresize: 'fit'});
}

function execute(binary, input) {
    var selected;
    // External triggers use scoped commands; menu entries carry a snapshot.
    if (input.charAt(0) === '{') {
        selected = JSON.parse(input);
    } else {
        var liveAction = findAction(input.trim().toLowerCase().replace(/\s+/g, ' '));
        selected = payload(liveAction, context(binary, liveAction.scope));
    }
    var action = findAction(selected.action);
    if (action.scope === 'workspace') {
        if (typeof selected.workspace !== 'string' || !selected.workspace) fail('No target workspace was captured. Reopen the workflow.');
        if (action.kind === 'flatten') {
            command(binary, ['flatten-workspace-tree', '--workspace', selected.workspace]);
        } else {
            command(binary, ['layout', '--root', '--workspace', selected.workspace, action.layout]);
        }
    } else {
        if (!Number.isSafeInteger(selected.windowId) || selected.windowId <= 0) fail('No target window was captured. Focus a window and reopen the workflow.');
        var target = ['--window-id', String(selected.windowId)];
        if (action.fullscreen !== undefined) {
            command(binary, ['fullscreen', action.fullscreen].concat(target));
        } else {
            if (action.kind === 'window-layout') command(binary, ['fullscreen', 'off'].concat(target));
            command(binary, ['layout'].concat(target, [action.layout]));
        }
    }
    return environment.notify_success === '1' || environment.notify_success === 'true' ? action.title + ' · ' + (action.scope === 'workspace' ? 'Workspace ' + selected.workspace : selected.app || 'Window ' + selected.windowId) : '';
}

function run(argv) {
    var mode = argv[0] || 'filter';
    try {
        if (mode === 'filter') return filter(argv[1] || '');
        if (mode === 'action') return execute(executable(), argv[1] || '');
        fail('Unsupported workflow mode.');
    } catch (error) {
        var message = String(error.message || error).replace(/[\r\n]+/g, ' ').trim();
        console.log('AeroSpace Control: ' + message);
        if (mode === 'filter') return JSON.stringify({items: [{title: 'AeroSpace Is Unavailable', subtitle: message, valid: false, icon: {path: 'icon.png'}}], skipknowledge: true, strictmods: true, iconresize: 'fit'});
        // Alfred's notification object displays errors; successful actions are quiet.
        return 'Error: ' + message;
    }
}
