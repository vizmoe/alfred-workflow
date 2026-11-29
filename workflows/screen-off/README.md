# Screen Off

Turn off display output from Alfred, then move the mouse or press a key to restore it. Clicks, scrolling, and modifier keys also restore the displays. The input continues to the active application, so choose a harmless key.

- `screenoff` disconnects external displays and blacks out the built-in display.
- `screenon` reconnects and restores the displays. It also retries interrupted recovery.
- `screentoggle` switches between off and on.

Run Lunar 7 on Apple Silicon with its `power` command available. macOS may move windows when an external display is removed from the desktop layout.

The workflow pauses Lunar's automatic brightness and temporarily manages displays marked unmanaged. It restores the original settings when the displays come back. Displays that were already in BlackOut stay blacked out when the session ends.

For sessions that black out the built-in display, the workflow temporarily enables Lunar's single-screen BlackOut option. Screen On restores the saved option when the session ends.

Double-click `screen-off.alfredworkflow` to import it into Alfred. Assign a keyboard shortcut in Alfred Preferences → Workflows → Screen Off. External triggers are `off`, `on`, and `toggle`. Use the bundle ID shown in the workflow's details.

## Recovery

Release the triggering key before the display changes begin. Continued input during setup cancels the action. Your normal macOS idle and lock timers still apply.

If recovery fails, open Lunar and run `screenon` again. Reconnect any display still awaiting recovery and retry. The workflow stores its restore point in `blackout.json` and logs failures in `last-error.json` in its Alfred data directory. End an existing Screen Off session before upgrading from a version that saves `brightness.json`.

The temporary input watcher and supervisor monitor one another. Either process can recover the session if the other exits. The input watcher uses aggregate activity counters to detect when to restore the displays.
