#!/usr/bin/env node
const { spawnSync } = require("node:child_process");

function openUrl(url) {
  if (!url) throw new Error("Missing CleanShot URL");
  const result = spawnSync("/usr/bin/open", [url], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || "open failed").trim());
  }
}

function finderSelectionPaths() {
  const script = [
    'tell application "Finder"',
    "set selectedItems to selection",
    "set output to {}",
    "repeat with itemRef in selectedItems",
    "try",
    "set end of output to POSIX path of (itemRef as alias)",
    "end try",
    "end repeat",
    "set AppleScript's text item delimiters to linefeed",
    "output as text",
    "end tell",
  ].join("\n");
  const result = spawnSync("/usr/bin/osascript", ["-e", script], { encoding: "utf8" });
  if (result.status !== 0) return [];
  return (result.stdout || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function primaryScreen() {
  const js = [
    'ObjC.import("AppKit");',
    "var s = $.NSScreen.screens;",
    "var r = [];",
    "for (var i = 0; i < s.count; i++) {",
    "  var f = s.objectAtIndex(i).frame;",
    "  r.push({w: f.size.width, h: f.size.height});",
    "}",
    "JSON.stringify(r)",
  ].join(" ");
  const result = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", js], { encoding: "utf8" });
  try {
    const screens = JSON.parse((result.stdout || "").trim());
    const first = screens && screens[0];
    if (first && first.w > 0 && first.h > 0) return { width: Math.round(first.w), height: Math.round(first.h) };
  } catch {}
  return { width: 1920, height: 1080 };
}

function recordPresetUrl(preset) {
  const screen = primaryScreen();
  const width = preset.scale ? Math.round(screen.width * preset.scale) : preset.width;
  const height = preset.scale ? Math.round(screen.height * preset.scale) : preset.height;
  const x = Math.max(0, Math.round((screen.width - width) / 2));
  const y = Math.max(0, Math.round((screen.height - height) / 2));
  const params = new URLSearchParams({
    x: String(x),
    y: String(y),
    width: String(width),
    height: String(height),
    display: "1",
  });
  return "cleanshot://record-screen?" + params.toString();
}

try {
  const directUrl = (process.env.cleanshot_url || "").trim();
  if (directUrl) {
    const paths = process.argv.slice(2).flatMap((arg) => String(arg || "").split("\t")).map((p) => p.trim()).filter(Boolean);
    if (!paths.length) {
      process.stdout.write("No file selected for CleanShot X");
      process.exit(1);
    }
    for (const filepath of paths) {
      openUrl(directUrl + "?filepath=" + encodeURIComponent(filepath));
    }
  } else {
    const payload = JSON.parse(process.argv[2] || "{}");
    if (payload.action === "open-with-finder-selection") {
      const paths = finderSelectionPaths();
      if (!paths.length) {
        if (payload.requireSelection) {
          process.stdout.write("No file selected in Finder");
          process.exit(1);
        }
        openUrl(payload.url);
      } else {
        for (const filepath of paths) {
          openUrl(payload.url + "?filepath=" + encodeURIComponent(filepath));
        }
      }
    } else if (payload.action === "record-preset") {
      openUrl(recordPresetUrl(payload.preset || {}));
    } else {
      openUrl(payload.url);
    }
  }
} catch (error) {
  process.stdout.write(error.message || "CleanShot X action failed");
  process.exit(1);
}
