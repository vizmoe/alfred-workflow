# Screen Off

Black out connected displays from Alfred, then move the mouse or press a key to restore them. Clicks, scrolling, and modifier keys also restore the displays. The input continues to the active application, so choose a harmless key.

- `screenoff` starts a BlackOut session.
- `screenon` restores the displays and can retry an interrupted recovery.
- `screentoggle` switches between off and on.

Run Lunar 7 with its `power` command available. The workflow uses Lunar's Darken mode, which keeps displays connected and uses the controls available for each display. A monitor with DDC disabled may use software dimming.

The workflow pauses Lunar's automatic brightness and temporarily manages displays marked unmanaged. It restores the original settings when the displays come back. Displays that were already in BlackOut stay blacked out when the session ends.

Double-click `screen-off.alfredworkflow` to import it into Alfred. Assign a keyboard shortcut in Alfred Preferences → Workflows → Screen Off. External triggers are `off`, `on`, and `toggle`. Use the bundle ID shown in the workflow's details.

## Recovery

Release the triggering key before blanking begins. Continued input during setup cancels the action. Your normal macOS idle and lock timers still apply.

If recovery fails, open Lunar and run `screenon` again. Reconnect any display still awaiting recovery and retry. The workflow stores its restore point in `blackout.json` and logs failures in `last-error.json` in its Alfred data directory. End an existing Screen Off session before upgrading from a version that saves `brightness.json`.

The temporary input watcher and supervisor monitor one another. Either process can recover the session if the other exits. The input watcher uses aggregate activity counters to detect when to restore the displays.
