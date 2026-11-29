# Screen Off

Turn off display output from Alfred, then move the mouse or press a key to restore it. Clicks, scrolling, and modifier keys also restore the displays. The input continues to the active application, so choose a harmless key.

- `screenoff` disconnects external displays and blacks out the built-in display.
- `screenon` reconnects and restores the displays. It also retries interrupted recovery.
- `screentoggle` switches between off and on.

With the built-in display online, Screen Off uses macOS display services to disconnect external outputs and turn off the built-in backlight. The disconnection applies to the current login session. macOS may move windows during the change.

Screen Off saves the built-in brightness and its automatic brightness setting. If Lunar manages the built-in display, the workflow temporarily releases that display from Lunar's control so its minimum brightness setting cannot relight the panel. Screen On restores the saved settings.

External-only setups use Lunar 7 for display control. macOS can enter a virtual display configuration when its last physical output is disconnected. The native interfaces are private and may change with macOS updates.

Double-click `screen-off.alfredworkflow` to import it into Alfred. Assign a keyboard shortcut in Alfred Preferences → Workflows → Screen Off. External triggers are `off`, `on`, and `toggle`. Use the bundle ID shown in the workflow's details.

## Recovery

Release the triggering key before the display changes begin. Continued input during setup cancels the action. Your normal macOS idle and lock timers still apply.

If recovery fails, reconnect any display still awaiting recovery and run `screenon` again. Open Lunar first if it was running at the start of the session. The workflow stores its restore point in `blackout.json` and logs failures in `last-error.json` in its Alfred data directory. End an existing Screen Off session before upgrading from a version that saves `brightness.json`.

The temporary input watcher and supervisor monitor one another. Either process can recover the session if the other exits. The input watcher uses aggregate activity counters to detect when to restore the displays.
