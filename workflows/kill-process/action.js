#!/usr/bin/env node
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");

function pbcopy(text) {
  const p = spawnSync("/usr/bin/pbcopy", { input: text || "" });
  if (p.status !== 0) throw new Error("pbcopy failed");
}

function killPid(pid, signal) {
  execFileSync("/bin/kill", [signal, String(pid)], { stdio: "ignore" });
}

function openLaunchPath(launchPath) {
  if (!launchPath) throw new Error("No launch path available");
  if (launchPath.endsWith(".app") || launchPath.endsWith(".prefPane")) {
    execFileSync("/usr/bin/open", [launchPath], { stdio: "ignore" });
  } else {
    spawnSync(launchPath, { detached: true, stdio: "ignore" });
  }
}

try {
  const payload = JSON.parse(process.argv[2] || "{}");
  if (payload.action === "copy-path") {
    pbcopy(payload.path || "");
  } else if (payload.action === "kill-all") {
    if (!payload.name || payload.name === "-") throw new Error("Cannot kill all unnamed processes");
    execFileSync("/usr/bin/killall", [payload.name], { stdio: "ignore" });
  } else if (payload.action === "force-kill") {
    killPid(payload.pid, "-KILL");
    for (const child of payload.childProcessIds || []) {
      try { killPid(child, "-KILL"); } catch {}
    }
  } else if (payload.action === "restart") {
    if (!payload.launchPath || !fs.existsSync(payload.launchPath)) throw new Error("Launch path unavailable");
    try { killPid(payload.pid, "-TERM"); } catch {}
    for (const child of payload.childProcessIds || []) {
      try { killPid(child, "-TERM"); } catch {}
    }
    setTimeout(() => {
      try {
        openLaunchPath(payload.launchPath);
      } catch (error) {
        process.exitCode = 1;
      }
    }, 700);
  } else {
    killPid(payload.pid, "-TERM");
    for (const child of payload.childProcessIds || []) {
      try { killPid(child, "-TERM"); } catch {}
    }
  }
} catch (error) {
  process.exit(1);
}
