#!/usr/bin/env node
const { spawnSync } = require("node:child_process");

function pbcopy(text) {
  const result = spawnSync("/usr/bin/pbcopy", { input: text || "" });
  if (result.status !== 0) throw new Error("pbcopy failed");
}

try {
  const payload = JSON.parse(process.argv[2] || "{}");
  if (payload.action === "open" || payload.action === "open-site") {
    const result = spawnSync("/usr/bin/open", ["https://ipcheck.ing"]);
    if (result.status !== 0) throw new Error("Failed to open IPCheck.ing");
  } else if (payload.action === "copy-details") {
    pbcopy([payload.ip, payload.source, payload.detail].filter(Boolean).join(" · "));
  } else {
    pbcopy(payload.ip || "");
  }
} catch (error) {
  process.stdout.write(error.message || "IPCheck action failed");
}
