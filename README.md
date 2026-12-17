# Alfred Workflows

Local Alfred workflows maintained by vizmoe. Each workflow lives in `workflows/<name>/`, with bundle ID `moe.viz.<name>.alfred` and **Created By** set to `vizmoe`.

The import combines Alfred's active synced preferences with workflows found only in the previous local preferences. Workflows are deduplicated by their Alfred directory ID, with the active copy taking precedence. The original enabled/disabled states are preserved. [sources.json](sources.json) records the source, original bundle ID, author, and website for every import.

## Install

Use Python 3.10 or later to build all workflows, or pass directory names to build individual ones:

```sh
python3 scripts/build.py
python3 scripts/build.py snapzy aerospace
open dist/snapzy.alfredworkflow
```

The generated `.alfredworkflow` files are ZIP archives with `info.plist` at the root. Install them with Alfred Powerpack, then review each workflow's configuration and its bundled usage instructions. Their new bundle IDs allow them to coexist with the installed originals; disable the original copy when switching to avoid duplicate keywords. Existing workflow data remains associated with the original bundle ID.

Workflow-specific tools and applications must already be installed. See each `info.plist`'s About text or its bundled README for requirements. For example, Snapzy requires Snapzy with URL Scheme integration enabled and `jq`; the Node-based workflows require Node.js; Calculate Anything requires PHP and its extensions. The Rime workflow includes a Swift executable built for Apple Silicon. Rebuild it for another architecture with `swiftc -O workflows/rime-custom-phrase/ccp.swift -o workflows/rime-custom-phrase/ccp`.

## Catalog

| Workflow | Source directory |
| --- | --- |
| AeroSpace | [aerospace](workflows/aerospace/) |
| BetterZip | [betterzip](workflows/betterzip/) |
| Bob | [bob](workflows/bob/) |
| Calculate Anything | [calculate-anything](workflows/calculate-anything/) |
| CleanShot X | [cleanshot-x](workflows/cleanshot-x/) |
| Dash | [dash](workflows/dash/) |
| Eudic | [eudic](workflows/eudic/) |
| Index Converter | [index-converter](workflows/index-converter/) |
| IPCheck | [ipcheck](workflows/ipcheck/) |
| Kill Process | [kill-process](workflows/kill-process/) |
| Memos | [memos](workflows/memos/) |
| Now Playing | [now-playing](workflows/now-playing/) |
| Rime Custom Phrase | [rime-custom-phrase](workflows/rime-custom-phrase/) |
| Screen Off | [screen-off](workflows/screen-off/) |
| Share with AirDrop | [share-with-airdrop](workflows/share-with-airdrop/) |
| Shrieking Chimes | [shrieking-chimes](workflows/shrieking-chimes/) |
| Snapzy | [snapzy](workflows/snapzy/) |
| Soulver | [soulver](workflows/soulver/) |
| System Settings | [system-settings](workflows/system-settings/) |
| Timer — Daniel Bader | [timer-daniel-bader](workflows/timer-daniel-bader/) |
| Timer — Yuri Mazursky | [timer-yuri-mazursky](workflows/timer-yuri-mazursky/) |

The two unrelated Timer workflows use author-qualified directory names to keep their bundle IDs distinct.

## Local configuration

Personal `prefs.plist` files, credentials, caches, and macOS metadata are excluded. The installed workflows are not modified by building these packages.

- Set `MEMOS_BASE_URL`, `MEMOS_TOKEN`, and default visibility in Memos's **Configure Workflow…** panel.
- Set Index Converter's `ALPHA_STREAM_BASE_URL` to the Alpha Stream server base URL and enter `ALPHA_STREAM_API_TOKEN` through **Configure Workflow…**. These fields have no preset values.
- Review the two Rime dictionary paths before adding phrases. Home-directory paths are portable, but the dictionaries must exist.
- Reapply other per-user configuration, such as API keys or application locations, after installation.

## Snapzy action icons

Snapzy includes an individual icon for every action. The editable [SVG sources and rendered PNGs](workflows/snapzy/icons/) are bundled with the workflow, so displaying them does not require an image tool. To regenerate a PNG after editing its SVG, use ImageMagick:

```sh
magick -background none workflows/snapzy/icons/capture-area.svg -strip workflows/snapzy/icons/capture-area.png
```

## Verification

On macOS with `jq` and Node.js installed:

```sh
python3 -m unittest discover -s tests -v
node --test tests/*.cjs
```

The checks cover import metadata, workflow connections, excluded personal settings, Index Converter's request configuration, Snapzy's action URLs and search output, distinct bundled icons, IPCheck's network errors, Tailnet detection, and location caching, and Screen Off's Lunar CLI compatibility. IPCheck tests substitute network responses, interface addresses, and CLI command runners; Screen Off tests substitute the command runner and filesystem lookup. These tests do not call public services or execute screenshot, recording, process termination, or display actions.

## Attribution

The normalized **Created By** field identifies the maintainer of this collection. Original authors and upstream websites are retained in [sources.json](sources.json), in the imported About text where applicable, and in existing license files. Bundled dependencies retain their license notices. Imported works remain subject to their respective licenses; this collection does not relicense them.
