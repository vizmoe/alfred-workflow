# Screen Off

Turn off display output from Alfred, then move the mouse or press a key to restore it. Clicks, scrolling, and modifier keys also restore the displays. The input continues to the active application, so choose a harmless key.

- `screenoff` turns off the built-in backlight and disconnects active external display outputs, including the last external display in a closed-lid setup.
- `screenon` reconnects and restores the displays. It also retries interrupted recovery.
- `screentoggle` switches between off and on.

Screen Off uses macOS display services. When the built-in display is online, it stays connected while its backlight and automatic brightness are turned off, and external outputs are disconnected. If Lunar is running and manages the built-in display, Screen Off temporarily releases that display from Lunar so Lunar's minimum brightness or display recovery cannot relight it, then restores Lunar management on wake. In external-only setups, a temporary virtual display keeps the desktop available while the physical outputs are disconnected, and is removed on wake. macOS may move windows when external displays disconnect.

For closed-lid use, connect the MacBook to power and use an external keyboard or mouse. Display changes apply to the current login session. The native interfaces are private and may change with macOS updates.

Double-click `screen-off.alfredworkflow` to import it into Alfred. Assign a keyboard shortcut in Alfred Preferences → Workflows → Screen Off. External triggers are `off`, `on`, and `toggle`. Use the bundle ID shown in the workflow's details.

## Recovery

Release the triggering key before the display changes begin. Continued input during setup cancels the action. Your normal macOS idle and lock timers still apply.

If recovery fails, reconnect any display still awaiting recovery and run `screenon` again. The workflow stores its restore point in `blackout.json` and logs failures in `last-error.json` in its Alfred data directory. End any active Screen Off session before upgrading.

The temporary input watcher and supervisor monitor one another. Either process can recover the session if the other exits. The input watcher uses aggregate activity counters to detect when to restore the displays.
