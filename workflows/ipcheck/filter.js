#!/usr/bin/env node
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { isIP } = require("node:net");

const query = (process.argv[2] || "").trim().replace(/^ipcheck\b\s*/i, "").toLowerCase();
const timeout = 1500;
const cliTimeout = 1000;
const workflowCache = process.env.alfred_workflow_cache || path.join(os.tmpdir(), "moe.viz.ipcheck.alfred");
const localIcon = "/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericNetworkIcon.icns";
const internetIcon = "/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/InternetLocation.icns";
const failedIcon = "/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/AlertCautionBadgeIcon.icns";
const tailscaleAppCli = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
const surgeAppCli = "/Applications/Surge.app/Contents/Applications/surge-cli";
const surgeExtraProbeLimit = 8;
const locationTTL = 5 * 60 * 1000;
const locations = new Map();

function flag(countryCode) {
  if (!countryCode) return "";
  return countryCode.toUpperCase().replace(/./g, (char) => String.fromCodePoint(127397 + char.charCodeAt(0)));
}

function timeoutSignal(ms) {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms).unref();
  return controller.signal;
}

function traceIp(text) {
  return text.split("\n").find((line) => line.startsWith("ip="))?.split("=")[1]?.trim() || "";
}

function requestFailure(error) {
  if (["AbortError", "TimeoutError"].includes(error.name)) return "Request timed out";
  const code = error.cause?.code || error.code || error.cause?.errors?.[0]?.code;
  const messages = {
    EHOSTUNREACH: "Host unreachable; check network routing or VPN support",
    ENETUNREACH: "Network unreachable; check network routing or VPN support",
    ECONNRESET: "Connection reset by the network or server",
    ECONNREFUSED: "Connection refused",
    ENOTFOUND: "DNS lookup failed",
    EAI_AGAIN: "DNS lookup temporarily unavailable",
  };
  return code ? `${messages[code] || "Network request failed"} (${code})` : error.message || "Network request failed";
}

async function external(source, url, kind = "trace", family = 0) {
  try {
    const res = await fetch(url, { signal: timeoutSignal(timeout) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ip = kind === "json" ? (await res.json())?.data?.ip : traceIp(await res.text());
    const actualFamily = typeof ip === "string" ? isIP(ip) : 0;
    if (!actualFamily) throw new Error("Endpoint did not return a valid IP address");
    if (family && actualFamily !== family) throw new Error(`Endpoint returned IPv${actualFamily}; expected IPv${family}`);
    return { ip, source, family };
  } catch (error) {
    return { ip: "", source, family, error: requestFailure(error) };
  }
}

async function location(ip) {
  const cacheFile = path.join(workflowCache, "locations", `${encodeURIComponent(ip)}.json`);
  try {
    const cached = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    if (cached.expiresAt > Date.now() && typeof cached.detail === "string" && typeof cached.countryCode === "string") {
      return { detail: cached.detail, countryCode: cached.countryCode };
    }
  } catch {}
  try {
    const res = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}`, { signal: timeoutSignal(timeout) });
    if (!res.ok) {
      return { detail: res.status === 429 ? "Location lookup rate limited" : `Location lookup HTTP ${res.status}` };
    }
    const data = await res.json();
    if (data.status !== "success") return { detail: "Location unavailable" };
    const countryCode = /^[a-z]{2}$/i.test(data.countryCode || "") ? data.countryCode.toUpperCase() : "";
    const place = [data.city, data.regionName, data.country].filter(Boolean).join(", ");
    const result = { countryCode, detail: place + (countryCode ? ` ${flag(countryCode)}` : "") || "Location unavailable" };
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify({ ...result, expiresAt: Date.now() + locationTTL }));
    } catch {}
    return result;
  } catch (error) {
    return { detail: `Location unavailable: ${requestFailure(error)}` };
  }
}

async function enrich(row) {
  if (!row.ip) {
    row.detail = row.error;
    return row;
  }
  if (isNonPublicGroup(row.group) || isLocal(row.ip)) {
    row.detail = row.detail || row.group || "Local IP";
    row.iconPath = localIcon;
    return row;
  }
  if (!locations.has(row.ip)) locations.set(row.ip, location(row.ip));
  Object.assign(row, await locations.get(row.ip));
  const flagPath = await flagIcon(row.countryCode);
  row.iconPath = flagPath || internetIcon;
  row.iconResize = flagPath ? "fit" : "";
  return row;
}

async function flagIcon(countryCode) {
  const code = String(countryCode || "").trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(code)) return "";
  const rawDir = path.join(workflowCache, "flags", "raw-640");
  const rawFile = path.join(rawDir, `${code}.png`);
  if (fs.existsSync(rawFile)) return rawFile;
  try {
    fs.mkdirSync(rawDir, { recursive: true });
    const res = await fetch(`https://flagcdn.com/w640/${code}.png`, { signal: timeoutSignal(1000) });
    if (!res.ok) return "";
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length < 100) return "";
    fs.writeFileSync(rawFile, bytes);
    return rawFile;
  } catch {
    return "";
  }
}

function isCGNAT(ip) {
  return isIP(ip) === 4 && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);
}

function isTailnetIPv6(ip) {
  return isIP(ip) === 6 && /^fd7a:115c:a1e0:/i.test(ip);
}

function isTailnetInterfaceName(name) {
  return /^(utun\d+|tailscale\d*|ts\d+)$/i.test(name || "");
}

function isNonPublicGroup(group) {
  return /^(Local|Tailnet)\b/.test(String(group || ""));
}

function normalizeIpKey(ip) {
  return String(ip || "").trim().toLowerCase();
}

function trimTrailingDot(name) {
  return String(name || "").trim().replace(/\.$/, "");
}

function runCommand(file, args, options = {}) {
  return new Promise((resolve) => {
    try {
      execFile(file, args, { timeout: cliTimeout, maxBuffer: 4 * 1024 * 1024, ...options }, (error, stdout) => {
        if (error) {
          resolve({ ok: false, code: error.code || "", stdout: "" });
          return;
        }
        resolve({ ok: true, code: "", stdout: String(stdout || "") });
      });
    } catch (error) {
      resolve({ ok: false, code: error.code || "", stdout: "" });
    }
  });
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function tailnetRow(ip, source, nodeName, extraKeywords = []) {
  const family = isIP(ip);
  if (!family) return null;
  const group = `Tailnet IPv${family}`;
  const label = trimTrailingDot(nodeName);
  return {
    ip,
    source,
    group,
    detail: label ? `${group} · ${label}` : group,
    keywords: ["tailnet", "tailscale", ...extraKeywords],
  };
}

async function tailscaleCliIps() {
  const env = { ...process.env, TERM: process.env.TERM || "xterm-256color", SHLVL: process.env.SHLVL || "1" };
  let res = await runCommand("tailscale", ["status", "--json"], { env });
  if (!res.ok && res.code === "ENOENT" && fs.existsSync(tailscaleAppCli)) {
    res = await runCommand(tailscaleAppCli, ["status", "--json"], { env });
  }
  if (!res.ok) return [];
  const data = parseJson(res.stdout);
  if (!data || data.BackendState !== "Running" || !data.Self) return [];
  const ips = Array.isArray(data.Self.TailscaleIPs) ? data.Self.TailscaleIPs : [];
  const nodeName = trimTrailingDot(data.Self.DNSName || data.Self.HostName || "");
  return ips.map((ip) => tailnetRow(ip, "Tailscale", nodeName)).filter(Boolean);
}

async function surgeTailscaleIps() {
  let surgeBin = "surge-cli";
  let groupRes = await runCommand(surgeBin, ["--raw", "dump", "policy-group-sub-policies"]);
  if (!groupRes.ok && groupRes.code === "ENOENT" && fs.existsSync(surgeAppCli)) {
    surgeBin = surgeAppCli;
    groupRes = await runCommand(surgeBin, ["--raw", "dump", "policy-group-sub-policies"]);
  }
  if (!groupRes.ok) return [];

  const groupData = parseJson(groupRes.stdout);
  const tailscalePolicies = new Set();
  const knownNonTailscale = new Set();
  for (const entries of Object.values(groupData?.map || {})) {
    for (const entry of entries || []) {
      if (!entry || entry.isGroup || !entry.name) continue;
      if (/^tailscale$/i.test(entry.typeDescription || "")) {
        tailscalePolicies.add(entry.name);
      } else if (entry.typeDescription) {
        knownNonTailscale.add(entry.name);
      }
    }
  }

  const readPolicyStatus = async (policyName) => {
    const statusRes = await runCommand(surgeBin, ["--raw", "proxy-runtime-status", policyName]);
    if (!statusRes.ok) return [];
    const ts = parseJson(statusRes.stdout)?.tailscale;
    if (!ts || /^(stopped|disabled|disconnected|error|unconfigured)$/i.test(ts.state || "")) return [];
    const source = `Surge (${policyName})`;
    const nodeName = trimTrailingDot(ts.selfName || ts.hostname || "");
    const rows = [];
    if (isIP(ts.selfIPv4) === 4) rows.push(tailnetRow(ts.selfIPv4, source, nodeName, ["surge"]));
    if (!ts.disableIPv6 && isIP(ts.selfIPv6) === 6) rows.push(tailnetRow(ts.selfIPv6, source, nodeName, ["surge"]));
    return rows.filter(Boolean);
  };

  const [knownRows, policyRes] = await Promise.all([
    Promise.all([...tailscalePolicies].map(readPolicyStatus)),
    runCommand(surgeBin, ["--raw", "dump", "policy"]),
  ]);

  const extraCandidates = [];
  if (policyRes.ok) {
    const policyData = parseJson(policyRes.stdout);
    const standalone = (policyData?.proxies || []).filter(
      (name) => typeof name === "string" && name && !tailscalePolicies.has(name) && !knownNonTailscale.has(name),
    );
    standalone.sort((a, b) => Number(/tailscale|tailnet/i.test(b)) - Number(/tailscale|tailnet/i.test(a)));
    extraCandidates.push(...standalone.slice(0, surgeExtraProbeLimit));
  }
  const extraRows = await Promise.all(extraCandidates.map(readPolicyStatus));
  return [...knownRows.flat(), ...extraRows.flat()];
}

function mergeInterfaceAndTailnet(locals, cliRows) {
  const merged = locals.map((row) => ({ ...row }));
  const byIp = new Map();
  for (const row of merged) {
    const key = normalizeIpKey(row.ip);
    if (key && !byIp.has(key)) byIp.set(key, row);
  }
  for (const row of cliRows) {
    const key = normalizeIpKey(row.ip);
    if (!key) continue;
    const existing = byIp.get(key);
    if (existing) {
      if (existing.iface) {
        existing.source = row.source.includes("(") ? row.source : `${row.source} (${existing.iface})`;
        existing.group = row.group;
        existing.detail = row.detail;
        existing.keywords = [...new Set([...(existing.keywords || []), ...(row.keywords || []), existing.iface])];
        delete existing.iface;
      }
      continue;
    }
    byIp.set(key, row);
    merged.push(row);
  }
  return merged;
}

function localIps() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const [name, entries] of Object.entries(nets)) {
    const list = entries || [];
    const hasTailnetV6 = list.some((net) => !net.internal && net.family === "IPv6" && isTailnetIPv6(net.address));
    const tailnetInterface = hasTailnetV6 || isTailnetInterfaceName(name);
    for (const net of list) {
      if (net.internal) continue;
      if (net.family === "IPv4") {
        if (isCGNAT(net.address) && tailnetInterface) {
          out.push({ ip: net.address, source: name, group: "Tailnet IPv4", detail: "Tailnet IPv4", iface: name, keywords: ["tailnet", "tailscale"] });
        } else {
          out.push({ ip: net.address, source: name, group: "Local IPv4", iface: name });
        }
      }
      if (net.family === "IPv6") {
        if (isTailnetIPv6(net.address)) {
          out.push({ ip: net.address, source: name, group: "Tailnet IPv6", detail: "Tailnet IPv6", iface: name, keywords: ["tailnet", "tailscale"] });
        } else if (!net.address.startsWith("fe80") && !/^(fc|fd)/i.test(net.address)) {
          out.push({ ip: net.address, source: name, group: "Local IPv6", iface: name });
        }
      }
    }
  }
  return out;
}

function isLocal(ip) {
  return (
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|198\.(18|19)\.)/.test(ip) ||
    isCGNAT(ip) ||
    /^(fc|fd|fe80|::1)/i.test(ip)
  );
}

function ipFamily(ip) {
  return isIP(ip || "") || 9;
}

function sortGroup(row) {
  const family = ipFamily(row.ip);
  const group = String(row.group || "");
  const isLocalGroup = group.startsWith("Local");
  const isTailnetGroup = group.startsWith("Tailnet");
  if (family === 4 && isLocalGroup) return 0;
  if (family === 4 && isTailnetGroup) return 1;
  if (family === 4) return 2;
  if (family === 6 && isLocalGroup) return 3;
  if (family === 6 && isTailnetGroup) return 4;
  if (family === 6) return 5;
  return 6;
}

function item(row) {
  const match = [row.ip, row.source, row.detail, row.group, ...(row.keywords || [])].filter(Boolean).join(" ");
  if (query && !match.toLowerCase().includes(query)) return null;
  const payload = (action) => JSON.stringify({ action, ip: row.ip, source: row.source, detail: row.detail });
  const valid = Boolean(isIP(row.ip));
  const title = valid ? row.ip : `${row.family ? `IPv${row.family}` : "IP"} lookup unavailable`;
  const iconPath = valid ? (row.iconPath || internetIcon) : failedIcon;
  const icon = valid && row.iconResize ? { path: iconPath, resize: row.iconResize } : { path: iconPath };
  return {
    uid: `${row.source}:${row.ip || "unavailable"}`,
    title,
    subtitle: `${row.source}${row.detail ? " · " + row.detail : ""}`,
    arg: payload("copy"),
    match,
    valid,
    icon,
    mods: {
      cmd: valid ? { arg: payload("open"), subtitle: "Open IPCheck.ing" } : { valid: false, subtitle: "No IP to open" },
      alt: valid ? { arg: payload("copy-details"), subtitle: "Copy IP with details" } : { valid: false, subtitle: "No details to copy" },
    },
    text: { copy: row.ip, largetype: `${row.ip}\n${row.source}\n${row.detail || ""}` },
  };
}

const externalSources = [
  ["IPCheck.ing IPv4", "https://4.ipcheck.ing/cdn-cgi/trace", 4],
  ["IPCheck.ing IPv6", "https://6.ipcheck.ing/cdn-cgi/trace", 6],
  ["IPCheck DualStack", "https://64.ipcheck.ing/cdn-cgi/trace", 0],
  ["Cloudflare IPv4", "https://1.0.0.1/cdn-cgi/trace", 4],
  ["Cloudflare IPv6", "https://[2606:4700:4700::1111]/cdn-cgi/trace", 6],
];

(async () => {
  const locals = localIps();
  const [tailscaleRows, surgeRows, externals] = await Promise.all([
    tailscaleCliIps(),
    surgeTailscaleIps(),
    Promise.all([
      ...externalSources.map(([name, url, family]) => external(name, url, "trace", family)),
      external("IPIP.net", "https://myip.ipip.net/json", "json"),
    ]),
  ]);
  const interfacesAndTailnet = mergeInterfaceAndTailnet(locals, [...tailscaleRows, ...surgeRows]);
  const rows = [...interfacesAndTailnet, ...externals].map((row, index) => ({ ...row, originalIndex: index }));
  await Promise.all(rows.map(enrich));
  rows.sort((a, b) => sortGroup(a) - sortGroup(b) || a.originalIndex - b.originalIndex);
  const items = rows.map(item).filter(Boolean);
  items.push({
    uid: "ipcheck-open-site",
    title: "Open IPCheck.ing",
    subtitle: "More network details in browser",
    match: "open ipcheck.ing browser website details",
    arg: JSON.stringify({ action: "open-site" }),
    icon: { path: "icon.png" },
  });
  const response = {
    skipknowledge: true,
    strictmods: true,
    iconresize: "fit",
    items: items.length ? items : [{ title: "No IPs found", subtitle: "Try another query", valid: false, icon: { path: "icon.png" } }],
  };
  if (!query && externals.some((row) => Boolean(isIP(row.ip)))) {
    response.cache = { seconds: 10, loosereload: true };
  }
  console.log(JSON.stringify(response));
})();
