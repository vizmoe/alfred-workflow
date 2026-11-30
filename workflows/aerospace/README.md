# AeroSpace Control

Set workspace layouts and the focused window or container from Alfred. All workflow controls, configuration, and messages are in English. Every operation selects an explicit state.

## Usage

Type `aerospace` in Alfred, choose **Workspace** or **Container / Window**, then choose a command. You can also type the full input directly. Press Return to run a selected command. Tab completes a scope or command.

### Workspace commands

Type `aerospace workspace` to list commands for the focused workspace. Its layout has exactly four choices:

- `aerospace workspace h_tiles`: **Horizontal Tiles** — arrange the workspace root side-by-side.
- `aerospace workspace v_tiles`: **Vertical Tiles** — arrange the workspace root top-to-bottom.
- `aerospace workspace h_accordion`: **Horizontal Accordion** — use an accordion along the horizontal axis.
- `aerospace workspace v_accordion`: **Vertical Accordion** — use an accordion along the vertical axis.

`aerospace workspace flatten-workspace-tree` removes nested tiling groups in the focused workspace.

### Container and window commands

Type `aerospace container` to list commands for the focused window or its parent container:

- `aerospace container h_tiles` / `v_tiles`: arrange the focused window's parent container side-by-side / top-to-bottom.
- `aerospace container h_accordion` / `v_accordion`: set its parent container to a horizontal / vertical accordion.
- `aerospace container floating`: exit AeroSpace fullscreen and make the focused window floating.
- `aerospace container tiling`: exit AeroSpace fullscreen and make the focused window tiling.
- `aerospace container fullscreen on`: enter AeroSpace fullscreen.
- `aerospace container fullscreen off`: exit AeroSpace fullscreen.

These are Alfred inputs. Workspace layout commands call `aerospace layout --root --workspace <name> <layout>`. Container layout commands call `aerospace layout --window-id <id> <layout>` to change that window's parent container. Container layout choices are unavailable for floating windows; choose **Tiling** first.

Workspace layout commands target the **workspace root**, including when the focused window floats. Nested groups remain intact until you choose **Flatten Workspace Tree**. Flattening does not run `balance-sizes` or change floating windows to tiling.

Fullscreen means **AeroSpace fullscreen**. It stays in the AeroSpace workspace and preserves configured outer gaps. It does not create a macOS native fullscreen Space.

The menu shows the target workspace, application, and current layout. Selection captures a workspace name or window ID and passes it explicitly to AeroSpace. If that window closes before execution, the action reports an error instead of falling back to another window. Container and window commands are unavailable on an empty workspace; workspace commands remain available.

## Requirements and installation

- macOS with Alfred 5 or Alfred 6 and a Powerpack license.
- AeroSpace running with Accessibility permission. Tested with **AeroSpace 0.21.3-Beta**; requires `layout --root --workspace` and the current JSON list format.
- Only built-in macOS `zsh` and JavaScript for Automation are used at runtime. No Python, Node.js, or additional package installation is required.

Double-click **AeroSpace Control.alfredworkflow** to import. If already installed, use it directly.

Open Workflow Configuration to change:

- **Keyword**: `aerospace` by default.
- **AeroSpace CLI Path**: leave blank to search `/opt/homebrew/bin/aerospace`, `/usr/local/bin/aerospace`, then `PATH`. Set an absolute path if using a custom installation.
- **Success Notifications**: off by default. Errors are sent to an Alfred notification and the workflow debugger.

## External trigger

Bundle ID: `moe.viz.aerospace.alfred`. Trigger ID: `action`. Pass a scoped command without the Alfred keyword, for example `workspace h_tiles`, `workspace flatten-workspace-tree`, `container floating`, or `container fullscreen off`. The accepted commands are the same as those listed above. Unscoped commands are rejected.

## Troubleshooting

If `AeroSpace.app` is not running when a command or menu is invoked, the workflow starts `AeroSpace.app` in the background and waits for the server to become ready. If the menu still reports that AeroSpace is unavailable, verify that `AeroSpace.app` is installed and has Accessibility access in System Settings. For a missing executable, set AeroSpace CLI Path in Workflow Configuration. Failed or timed-out commands appear in the Alfred debugger. Commands time out after four seconds; reopening the menu refreshes the target.

## Credits

Created by **shiro** · Category **Tools**.

Independent Alfred integration for [AeroSpace](https://github.com/nikitabobko/AeroSpace). The workflow's main icon is converted from AeroSpace 0.21.3-Beta's application icon. AeroSpace and its icon are distributed under the MIT license; see `AEROSPACE-LICENSE.txt`. The command diagrams are original artwork, with editable SVG sources and PNG exports in `icons/`, covered by the workflow's MIT license; see `LICENSE.txt`.

Command reference: [layout](https://nikitabobko.github.io/AeroSpace/commands#layout), [fullscreen](https://nikitabobko.github.io/AeroSpace/commands#fullscreen), and [flatten-workspace-tree](https://nikitabobko.github.io/AeroSpace/commands#flatten-workspace-tree).
