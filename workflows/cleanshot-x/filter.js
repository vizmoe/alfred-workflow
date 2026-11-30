#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");

const rawQuery = (process.argv[2] || "").trim().replace(/^(csx|cleanshotx?|clean shot x)\b\s*/i, "");
const query = normalize(rawQuery);
const terms = query.split(/\s+/).filter(Boolean);
const commands = [];

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[()]/g, " ")
    .replace(/[^a-z0-9.:%/-]+/g, " ")
    .trim();
}

function icon(iconName) {
  const relative = path.join("assets", iconName || "command-icon.png");
  return fs.existsSync(path.join(__dirname, relative)) ? relative : "icon.png";
}

function add(command) {
  commands.push({ primary: true, ...command });
}

function openPayload(url, title) {
  return { action: "open-url", url, title };
}

function payloadFor(command) {
  return JSON.stringify(command.payload || openPayload(command.url, command.title));
}

function matches(command) {
  if (!terms.length) return command.primary !== false;
  const haystack = normalize([command.title, command.subtitle, command.url, command.keywords].flat().filter(Boolean).join(" "));
  return terms.every((term) => haystack.includes(term));
}

function itemFor(command) {
  const item = {
    uid: "cleanshotx:" + command.uid,
    title: command.title,
    subtitle: command.subtitle,
    arg: payloadFor(command),
    icon: { path: icon(command.icon) },
    text: { copy: command.url || command.title, largetype: command.title + "\n" + command.subtitle },
  };
  if (command.mods) {
    item.mods = Object.fromEntries(
      Object.entries(command.mods).map(([key, mod]) => [
        key,
        {
          arg: payloadFor(mod),
          subtitle: mod.subtitle || mod.title,
          valid: true,
          icon: { path: icon(mod.icon || command.icon) },
        },
      ]),
    );
  }
  return item;
}

const captureActions = [
  { value: "copy", title: "Copy", subtitle: "Copy after capture", keywords: "clipboard" },
  { value: "save", title: "Save", subtitle: "Save after capture", keywords: "file" },
  { value: "annotate", title: "Annotate", subtitle: "Open annotation after capture", keywords: "edit markup" },
  { value: "upload", title: "Upload", subtitle: "Upload after capture", keywords: "cloud share" },
  { value: "pin", title: "Pin", subtitle: "Pin after capture", keywords: "overlay floating" },
];

function addCaptureMode(mode) {
  const actionUrl = (value) => mode.url + "?action=" + encodeURIComponent(value);
  add({
    uid: mode.uid,
    title: mode.title,
    subtitle: mode.subtitle + " · variants: copy, save, annotate, upload, pin",
    url: mode.url,
    icon: mode.icon,
    keywords: [mode.keywords, "screenshot capture copy save annotate upload pin"],
    mods: {
      cmd: { title: mode.title + " Copy", subtitle: "Copy after capture", url: actionUrl("copy"), icon: mode.icon },
      alt: { title: mode.title + " Save", subtitle: "Save after capture", url: actionUrl("save"), icon: mode.icon },
      ctrl: { title: mode.title + " Annotate", subtitle: "Annotate after capture", url: actionUrl("annotate"), icon: mode.icon },
      shift: { title: mode.title + " Pin", subtitle: "Pin after capture", url: actionUrl("pin"), icon: mode.icon },
    },
  });
  for (const action of captureActions) {
    add({
      uid: mode.uid + "-" + action.value,
      primary: false,
      title: mode.title + " - " + action.title,
      subtitle: mode.subtitle + " · " + action.subtitle,
      url: actionUrl(action.value),
      icon: mode.icon,
      keywords: [mode.keywords, action.keywords, "screenshot capture", action.value],
    });
  }
}

add({
  uid: "all-in-one",
  title: "All in One",
  subtitle: "Capture, record, and crop from CleanShot X",
  url: "cleanshot://all-in-one",
  icon: "all-in-one.png",
  keywords: "capture record crop",
});

for (const mode of [
  { uid: "capture-area", title: "Capture Area", subtitle: "Selection tool capture", url: "cleanshot://capture-area", icon: "capture-area.png", keywords: "selection region" },
  { uid: "capture-window", title: "Capture Window", subtitle: "Window capture", url: "cleanshot://capture-window", icon: "capture-window.png", keywords: "window app" },
  { uid: "capture-fullscreen", title: "Capture Fullscreen", subtitle: "Fullscreen screenshot", url: "cleanshot://capture-fullscreen", icon: "capture-fullscreen.png", keywords: "screen full" },
  { uid: "capture-previous-area", title: "Capture Previous Area", subtitle: "Reuse the previous selected area", url: "cleanshot://capture-previous-area", icon: "capture-previous-area.png", keywords: "previous region repeat" },
  { uid: "self-timer", title: "Self Timer", subtitle: "Timer based screen capture", url: "cleanshot://self-timer", icon: "self-timer.png", keywords: "timer delay" },
]) {
  addCaptureMode(mode);
}

add({ uid: "scrolling-capture", title: "Scrolling Capture", subtitle: "Capture content beyond the visible screen", url: "cleanshot://scrolling-capture", icon: "scrolling-capture.png", keywords: "scroll long page" });
add({ uid: "record-screen", title: "Record Screen", subtitle: "Start a screen recording", url: "cleanshot://record-screen", icon: "record-screen.png", keywords: "video movie" });
add({ uid: "capture-text", title: "Capture Text (OCR)", subtitle: "Capture text using OCR", url: "cleanshot://capture-text", icon: "capture-text.png", keywords: "ocr text recognition" });

for (const preset of [
  { id: "default-fullscreen", name: "Fullscreen", scale: 1 },
  { id: "default-75", name: "75% of Screen", scale: 0.75 },
  { id: "default-50", name: "50% of Screen", scale: 0.5 },
  { id: "default-1080p", name: "1080p", width: 1920, height: 1080 },
  { id: "default-720p", name: "720p", width: 1280, height: 720 },
  { id: "default-4k", name: "4K", width: 3840, height: 2160 },
  { id: "default-ig-story", name: "Instagram Story", width: 1080, height: 1920 },
  { id: "default-yt-shorts", name: "YouTube Shorts", width: 1080, height: 1920 },
]) {
  add({
    uid: "record-preset-" + preset.id,
    primary: false,
    title: "Record Screen - " + preset.name,
    subtitle: "Start a centered CleanShot recording preset",
    payload: { action: "record-preset", preset, title: "Record Screen - " + preset.name },
    icon: "record-screen.png",
    keywords: ["record screen preset video", preset.name, preset.width && preset.height ? preset.width + "x" + preset.height : ""],
  });
}

add({ uid: "open-history", title: "Open History", subtitle: "Show screenshots history", url: "cleanshot://open-history", icon: "open-history.png", keywords: "recent screenshots" });
add({ uid: "view-uploads", title: "View Uploads", subtitle: "Open CleanShot Cloud uploads", url: "cleanshot://view-uploads", icon: "view-uploads.png", keywords: "cloud upload history" });
add({ uid: "open-settings", title: "Open Settings", subtitle: "Open CleanShot X settings", url: "cleanshot://open-settings", icon: "open-settings.png", keywords: "preferences config api" });

for (const tab of [
  ["general", "General"],
  ["wallpaper", "Wallpaper"],
  ["shortcuts", "Shortcuts"],
  ["quickaccess", "Quick Access"],
  ["recording", "Recording"],
  ["screenshots", "Screenshots"],
  ["annotate", "Annotate"],
  ["cloud", "Cloud"],
  ["advanced", "Advanced"],
  ["about", "About"],
]) {
  add({
    uid: "open-settings-" + tab[0],
    primary: tab[0] === "advanced",
    title: "Open " + tab[1] + " Settings",
    subtitle: tab[0] === "advanced" ? "Enable or check CleanShot X API access" : "Open the " + tab[1] + " settings tab",
    url: "cleanshot://open-settings?tab=" + tab[0],
    icon: "open-settings.png",
    keywords: ["settings preferences", tab[0], tab[1], tab[0] === "advanced" ? "api" : ""],
  });
}

add({
  uid: "annotate",
  title: "Annotate",
  subtitle: "Annotate selected Finder item, or open Annotate mode",
  payload: { action: "open-with-finder-selection", url: "cleanshot://open-annotate", title: "Annotate", allowEmpty: true },
  icon: "annotate.png",
  keywords: "edit markup selected finder file",
});
add({
  uid: "pin",
  title: "Pin Screenshot",
  subtitle: "Pin selected Finder item, or open Pin mode",
  payload: { action: "open-with-finder-selection", url: "cleanshot://pin", title: "Pin Screenshot", allowEmpty: true },
  icon: "pin.png",
  keywords: "pin overlay selected finder file",
});
add({
  uid: "add-quick-access-overlay",
  title: "Add Quick Access Overlay",
  subtitle: "Add selected Finder item to the CleanShot overlay",
  payload: { action: "open-with-finder-selection", url: "cleanshot://add-quick-access-overlay", title: "Add Quick Access Overlay", requireSelection: true },
  icon: "add-quick-access-overlay.png",
  keywords: "quick access overlay selected finder file",
});
add({ uid: "open-from-clipboard", title: "Open from Clipboard", subtitle: "Open image from clipboard", url: "cleanshot://open-from-clipboard", icon: "clipboard.png", keywords: "paste clipboard image" });
add({ uid: "toggle-desktop-icons", title: "Toggle Desktop Icons", subtitle: "Toggle desktop icons visibility", url: "cleanshot://toggle-desktop-icons", icon: "toggle-desktop-icons.png", keywords: "desktop icons hide show" });
add({ uid: "hide-desktop-icons", title: "Hide Desktop Icons", subtitle: "Hide desktop icons", url: "cleanshot://hide-desktop-icons", icon: "hide-desktop-icons.png", keywords: "desktop icons" });
add({ uid: "show-desktop-icons", title: "Show Desktop Icons", subtitle: "Show desktop icons", url: "cleanshot://show-desktop-icons", icon: "show-desktop-icons.png", keywords: "desktop icons" });
add({ uid: "restore-recently-closed", title: "Restore Recently Closed", subtitle: "Restore the recently closed overlay", url: "cleanshot://restore-recently-closed", icon: "restore.png", keywords: "restore recent overlay" });

const items = commands.filter(matches).map(itemFor);
if (!items.length) {
  items.push({ title: "No CleanShot X commands found", subtitle: "Try another query", valid: false, icon: { path: "icon.png" } });
}
console.log(JSON.stringify({ strictmods: true, iconresize: "fit", items }));
