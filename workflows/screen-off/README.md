# Screen Off

Turn display backlights off from Alfred, then move the mouse or press any key to restore the previous brightness. Clicks, scrolling, and modifier keys also restore it. The input continues to the active application, so choose a harmless key if you do not want to type into it.

- `screenoff`: Save the current display states and turn their backlights off.
- `screenon`: Restore the saved states manually, including as a recovery command.
- `screentoggle`: Switch between off and restored brightness.

The workflow waits briefly for the Return key or hotkey release to finish before blanking. Continued input during preparation cancels the action. Temporary recovery processes run only for the off session and its cleanup; no login item or persistent service is installed.

## Lunar automatic brightness

When Lunar is running, the workflow saves the automatic-brightness pause setting for each connected display managed by Lunar, then pauses adaptation before turning off the backlights. It waits for an existing built-in brightness transition to finish. If Lunar cannot confirm the pause, the off action is cancelled and the saved settings are restored.

Mouse or keyboard activity, `screenon`, and `screentoggle` restore the saved backlights and each display's previous Lunar pause setting. A display that was already paused remains paused. Once automatic brightness resumes, Lunar may adjust brightness to the current ambient light. Repeating `screenoff` keeps the original restore point.

## Displays and setup

The Mac's built-in display uses native brightness control. External displays require [BetterDisplay](https://betterdisplay.pro/) in `/Applications` or `~/Applications`, with working hardware brightness and backlight control for the monitor and its connection. The VG2481-4K was checked using this method. Other monitors and adapters may not support it. This workflow does not enable DDC or change BetterDisplay's settings for you.

All connected supported displays are controlled together. If a connected display cannot be read, the off action stops before changing any display. A failed write triggers restoration of the saved states. External displays are identified by UUID to avoid restoring brightness to the wrong monitor after a reconnect. A disconnected display's restore point is kept; run `screenon` after reconnecting it.

Double-click `Screen Off.alfredworkflow` to import it into Alfred. If the workflow is already installed, importing is unnecessary. An unassigned Hotkey is available in Alfred Preferences → Workflows → Screen Off. External triggers are `off`, `on`, and `toggle`; use the bundle ID shown in the workflow's details.

## Locking and recovery

This blanks the backlights without requesting macOS display sleep or locking the session. Your normal idle sleep and automatic lock timers still apply. Apple Watch unlock and password requirements remain unchanged. If macOS has locked in the meantime, restoring brightness does not bypass that lock.

The helper checks aggregate input activity counters. It does not read key contents, suppress input, reset the idle timer, or request Input Monitoring access.

If automatic restoration fails, use `screenon`. For the built-in display, the brightness-up key also provides a recovery path. For an external monitor, use BetterDisplay's hardware backlight control or the monitor's own controls. Failed restoration keeps its saved state and records details in `last-error.json` inside this workflow's Alfred data directory.

If the workflow reports that macOS brightness control did not respond, and other apps cannot change brightness, restart macOS before retrying `screenon`. Saved restore points remain available after a timeout.

A temporary supervisor and input watcher monitor each other. If either exits unexpectedly, the surviving process restores the backlights and Lunar settings. An interrupted setup also rolls back. If both processes are forcibly killed, the computer loses power, or Lunar is unavailable during recovery, automatic cleanup cannot be guaranteed. The saved restore point remains available to `screenon`; restart Lunar first if it was closed. Avoid changing Lunar's pause setting manually while a Screen Off session owns it, because restoration uses the setting from before that session.

The built-in backlight interface is a private macOS API; a future system update may affect it. The workflow never falls back to a display sleep or lock command.
