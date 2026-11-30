#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");

const query = (process.argv[2] || "").trim().replace(/^killp\b\s*/i, "");
const defaultSortByCpu = String(process.env.default_sort || "").trim().toLowerCase() === "cpu";
const explicitCpu = /^cpu\b/i.test(query);
const explicitMem = /^(mem|memory)\b/i.test(query);
const sortByCpu = explicitCpu || (!explicitMem && defaultSortByCpu);
const sortByMemory = !sortByCpu;
const search = query.replace(/^(cpu|mem|memory)(?:\s+|$)/i, "").toLowerCase();

function prettyBytes(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${value} ${units[unit]}` : `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unit]}`;
}

function getOuterAppBundlePath(p) {
  return p.match(/^(.+?\.app)(?:\/|$)/)?.[1];
}

function getAppNameFromBundlePath(bundlePath) {
  return bundlePath.match(/([^/]+)\.app$/)?.[1] || bundlePath;
}

function getType(p) {
  if (/\.app(?:\/|$)/.test(p)) return "app";
  if (/\.prefPane(?:\/|$)/.test(p)) return "prefPane";
  return "process";
}

function parse(line) {
  const trimmed = line.trim();
  const match = trimmed.match(/^(\d+)\s+(\d+)\s+([\d.,]+)\s+(\d+)\s+(.*)$/);
  if (!match) return null;
  const [, pid, ppid, cpu, rss, command] = match;
  return {
    id: Number(pid),
    parent: Number(ppid),
    cpu: Number(cpu.replace(",", ".")) || 0,
    mem: Number(rss) * 1024,
    path: command,
    processName: command.split("/").pop() || command,
    type: getType(command),
  };
}

function groupApps(processes) {
  const groups = new Map();
  const out = [];
  for (const process of processes) {
    const bundle = getOuterAppBundlePath(process.path);
    if (!bundle) {
      out.push(process);
      continue;
    }
    if (!groups.has(bundle)) groups.set(bundle, []);
    groups.get(bundle).push(process);
  }
  for (const [bundle, group] of groups) {
    if (group.length === 1) {
      out.push(group[0]);
      continue;
    }
    const appName = getAppNameFromBundlePath(bundle);
    const ids = new Set(group.map((p) => p.id));
    const main = group.find((p) => p.processName === appName) || group.find((p) => !ids.has(p.parent)) || group[0];
    out.push({
      ...main,
      cpu: group.reduce((sum, p) => sum + p.cpu, 0),
      mem: group.reduce((sum, p) => sum + p.mem, 0),
      type: "aggregatedApp",
      appName,
      path: main.path || bundle,
      childProcessCount: group.length - 1,
      childProcessIds: group.filter((p) => p.id !== main.id).map((p) => p.id),
    });
  }
  return out;
}

function launchPath(process) {
  const bundle = getOuterAppBundlePath(process.path);
  if (bundle && bundle.startsWith("/") && fs.existsSync(bundle)) return bundle;
  return process.path && process.path.startsWith("/") && fs.existsSync(process.path) ? process.path : "";
}

function itemFor(process) {
  const lp = launchPath(process);
  const title = process.appName || process.processName;
  const subtitleParts = [`PID ${process.id}`, `CPU ${process.cpu.toFixed(1)}%`, prettyBytes(process.mem)];
  if (process.childProcessCount) subtitleParts.push(`${process.childProcessCount + 1} processes`);
  if (process.path && process.path !== title) subtitleParts.push(process.path);
  const payload = (action) => JSON.stringify({ action, pid: process.id, name: process.processName, path: process.path, launchPath: lp, childProcessIds: process.childProcessIds || [] });
  return {
    uid: String(process.id),
    title,
    subtitle: subtitleParts.join(" · "),
    arg: payload("kill"),
    icon: lp ? { type: "fileicon", path: lp } : { path: "icon.png" },
    mods: {
      cmd: { arg: payload("force-kill"), subtitle: `Force kill ${title}` },
      alt: { arg: payload("kill-all"), subtitle: `Kill all processes named ${process.processName}` },
      ctrl: lp ? { arg: payload("restart"), subtitle: `Restart ${title}` } : { valid: false, subtitle: "Restart unavailable: no launch path" },
      shift: process.path ? { arg: payload("copy-path"), subtitle: "Copy process path" } : { valid: false, subtitle: "No path to copy" },
    },
    text: { copy: process.path || process.processName, largetype: subtitleParts.join("\n") },
  };
}

try {
  const stdout = execFileSync("/bin/ps", ["-eo", "pid,ppid,pcpu,rss,comm"], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
  let processes = stdout.split("\n").slice(1).map(parse).filter(Boolean).filter((p) => p.id !== process.pid);
  processes = groupApps(processes);
  processes = processes
    .filter((p) => !search || p.processName.toLowerCase().includes(search) || p.path.toLowerCase().includes(search) || String(p.id).includes(search) || (p.appName || "").toLowerCase().includes(search))
    .sort((a, b) => sortByMemory ? b.mem - a.mem : b.cpu - a.cpu)
    .slice(0, 80);
  const items = processes.map(itemFor);
  if (!items.length) items.push({ title: "No processes found", subtitle: "Try another query", valid: false, icon: { path: "icon.png" } });
  console.log(JSON.stringify({ skipknowledge: true, strictmods: true, iconresize: "fit", rerun: 2, items }));
} catch (error) {
  console.log(JSON.stringify({ skipknowledge: true, strictmods: true, iconresize: "fit", items: [{ title: "Failed to list processes", subtitle: error.message, valid: false, icon: { path: "icon.png" } }] }));
}
