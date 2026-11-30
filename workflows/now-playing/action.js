#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");

function findCli() {
  for (const candidate of [process.env.NOWPLAYING_CLI, "/opt/homebrew/bin/nowplaying-cli", "/usr/local/bin/nowplaying-cli"]) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  const result = spawnSync("/usr/bin/env", ["bash", "-lc", "command -v nowplaying-cli"], { encoding: "utf8", timeout: 700 });
  return result.status === 0 ? (result.stdout || "").trim() : "";
}

function pbcopy(text) {
  const result = spawnSync("/usr/bin/pbcopy", { input: text || "" });
  if (result.status !== 0) throw new Error("pbcopy failed");
}

function runCli(args) {
  const cli = findCli();
  if (!cli) throw new Error("nowplaying-cli not found");
  const result = spawnSync(cli, args, { stdio: "ignore", timeout: 2500 });
  if (result.status !== 0) throw new Error("nowplaying-cli failed");
}

try {
  const payload = JSON.parse(process.argv[2] || "{}");
  if (payload.action === "copy-summary" || payload.action === "copy-json") {
    pbcopy(payload.text || "");
  } else if (payload.action === "seek") {
    runCli(["seek", String(Math.max(0, Number(payload.seconds) || 0))]);
  } else if (payload.action === "open-bundle") {
    if (!payload.bundleIdentifier) throw new Error("Missing bundle identifier");
    const result = spawnSync("/usr/bin/open", ["-b", payload.bundleIdentifier], { stdio: "ignore" });
    if (result.status !== 0) throw new Error("open failed");
  } else if (["play", "pause", "togglePlayPause", "next", "previous"].includes(payload.action)) {
    runCli([payload.action]);
  } else {
    throw new Error("Unknown action");
  }
} catch {
  process.exit(1);
}
