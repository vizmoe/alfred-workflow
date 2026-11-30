#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");

const cli = findCli();
const rawQuery = (process.argv[2] || "").trim().replace(/^(np|nowplaying|now playing)\b\s*/i, "");
const query = normalize(rawQuery);
const terms = query.split(/\s+/).filter(Boolean);
const fields = [
  "title",
  "artist",
  "album",
  "composer",
  "genre",
  "duration",
  "elapsedTime",
  "playbackRate",
  "bundleIdentifier",
  "uniqueIdentifier",
  "timestamp",
];

function findCli() {
  for (const candidate of [process.env.NOWPLAYING_CLI, "/opt/homebrew/bin/nowplaying-cli", "/usr/local/bin/nowplaying-cli"]) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  const result = spawnSync("/usr/bin/env", ["bash", "-lc", "command -v nowplaying-cli"], { encoding: "utf8", timeout: 700 });
  return result.status === 0 ? (result.stdout || "").trim() : "";
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff:%./_-]+/g, " ")
    .trim();
}

function readNowPlaying() {
  if (!cli) return { error: "nowplaying-cli was not found. Install it with Homebrew: brew install nowplaying-cli" };
  const result = spawnSync(cli, ["get", "--json", ...fields], { encoding: "utf8", timeout: 1400 });
  if (result.error && result.error.code === "ETIMEDOUT") return { timedOut: true };
  if (result.error) return { error: result.error.message };
  const stdout = (result.stdout || "").trim();
  if (!stdout) return { error: "nowplaying-cli returned no output" };
  try {
    return { data: JSON.parse(stdout) };
  } catch {
    return { error: "Could not parse nowplaying-cli JSON output" };
  }
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function hasCurrentMedia(data) {
  return Boolean(data && (data.title || data.artist || data.album || data.bundleIdentifier || finiteNumber(data.duration) !== null));
}

function formatTime(value) {
  const seconds = finiteNumber(value);
  if (seconds === null) return "";
  const rounded = Math.max(0, Math.floor(seconds));
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = rounded % 60;
  if (h > 0) return h + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  return m + ":" + String(s).padStart(2, "0");
}

function playbackState(data) {
  const rate = finiteNumber(data.playbackRate);
  if (rate === null) return "Unknown";
  return rate > 0 ? "Playing" : "Paused";
}

function summary(data) {
  const title = data.title || "Untitled";
  const artist = data.artist || "";
  const album = data.album || "";
  if (artist && album) return title + " - " + artist + " (" + album + ")";
  if (artist) return title + " - " + artist;
  if (album) return title + " (" + album + ")";
  return title;
}

function detail(data) {
  const parts = [];
  if (data.artist) parts.push(data.artist);
  if (data.album) parts.push(data.album);
  const elapsed = formatTime(data.elapsedTime);
  const duration = formatTime(data.duration);
  if (elapsed || duration) parts.push((elapsed || "0:00") + (duration ? " / " + duration : ""));
  parts.push(playbackState(data));
  if (data.bundleIdentifier) parts.push(data.bundleIdentifier);
  return parts.filter(Boolean).join(" · ");
}

function payload(action, extra = {}) {
  return JSON.stringify({ action, ...extra });
}

function commandItem(command) {
  return {
    uid: "nowplaying:" + command.uid,
    title: command.title,
    subtitle: command.subtitle,
    arg: payload(command.action, command.extra || {}),
    icon: { path: command.icon || "icon.png" },
    keywords: command.keywords,
    text: { copy: command.title, largetype: command.title + "\n" + command.subtitle },
  };
}

function matches(item) {
  if (!terms.length) return true;
  const haystack = normalize([item.title, item.subtitle, item.keywords].filter(Boolean).join(" "));
  return terms.every((term) => haystack.includes(term));
}

const status = readNowPlaying();
const data = status.data || {};
const current = hasCurrentMedia(data);
const items = [];

if (!cli) {
  items.push({ uid: "nowplaying:missing-cli", title: "nowplaying-cli not found", subtitle: "Install it with Homebrew: brew install nowplaying-cli", valid: false, icon: { path: "icon.png" } });
} else if (current) {
  const copySummary = summary(data);
  items.push({
    uid: "nowplaying:current",
    title: data.title || "Now Playing",
    subtitle: detail(data) || "Current macOS media session",
    arg: payload("copy-summary", { text: copySummary }),
    icon: { path: "icon.png" },
    keywords: [data.title, data.artist, data.album, data.bundleIdentifier, "current now playing copy"].filter(Boolean).join(" "),
    mods: {
      cmd: { arg: payload("togglePlayPause"), subtitle: "Toggle play/pause" },
      alt: { arg: payload("next"), subtitle: "Next track" },
      ctrl: { arg: payload("previous"), subtitle: "Previous track" },
      shift: { arg: payload("copy-json", { text: JSON.stringify(data, null, 2) }), subtitle: "Copy raw nowplaying-cli JSON" },
    },
    text: { copy: copySummary, largetype: copySummary + "\n" + detail(data) },
  });
} else {
  const subtitle = status.timedOut ? "Metadata query timed out; playback controls are still available" : (status.error || "nowplaying-cli returned no current track");
  items.push({ uid: "nowplaying:no-media", title: "No current media session", subtitle, valid: false, icon: { path: "icon.png" }, keywords: "none empty stopped unavailable" });
}

const commands = [
  { uid: "toggle", title: "Toggle Play/Pause", subtitle: "Toggle the current macOS media session", action: "togglePlayPause", keywords: "toggle play pause resume media" },
  { uid: "play", title: "Play", subtitle: "Start or resume playback", action: "play", keywords: "play resume" },
  { uid: "pause", title: "Pause", subtitle: "Pause playback", action: "pause", keywords: "pause stop" },
  { uid: "next", title: "Next Track", subtitle: "Skip to the next item", action: "next", keywords: "next skip forward" },
  { uid: "previous", title: "Previous Track", subtitle: "Go to the previous item", action: "previous", keywords: "previous prev back" },
];

const elapsed = finiteNumber(data.elapsedTime);
if (elapsed !== null) {
  commands.push({ uid: "seek-plus-15", title: "Seek Forward 15 Seconds", subtitle: "Jump ahead in the current media session", action: "seek", extra: { seconds: Math.max(0, Math.round(elapsed + 15)) }, keywords: "seek forward scrub plus" });
  commands.push({ uid: "seek-minus-15", title: "Seek Back 15 Seconds", subtitle: "Jump back in the current media session", action: "seek", extra: { seconds: Math.max(0, Math.round(elapsed - 15)) }, keywords: "seek back rewind minus" });
}

if (current) {
  commands.push({ uid: "copy-summary", title: "Copy Now Playing Summary", subtitle: summary(data), action: "copy-summary", extra: { text: summary(data) }, keywords: "copy title artist album summary" });
  commands.push({ uid: "copy-json", title: "Copy Raw Now Playing JSON", subtitle: "Copy nowplaying-cli metadata as JSON", action: "copy-json", extra: { text: JSON.stringify(data, null, 2) }, keywords: "copy json raw metadata" });
  if (data.bundleIdentifier) {
    commands.push({ uid: "open-app", title: "Open Current Media App", subtitle: data.bundleIdentifier, action: "open-bundle", extra: { bundleIdentifier: data.bundleIdentifier }, keywords: "open app bundle player" });
  }
}

items.push(...commands.map(commandItem));
const filtered = items.filter(matches);
const output = {
  skipknowledge: true,
  strictmods: true,
  iconresize: "fit",
  items: filtered.length ? filtered : [{ title: "No Now Playing commands found", subtitle: "Try another query", valid: false, icon: { path: "icon.png" } }],
};
if (current && playbackState(data) === "Playing") {
  output.rerun = 1;
}
console.log(JSON.stringify(output));
