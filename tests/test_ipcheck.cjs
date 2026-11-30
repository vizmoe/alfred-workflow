const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const workflow = path.join(__dirname, '../workflows/ipcheck');
const source = fs.readFileSync(path.join(workflow, 'filter.js'), 'utf8');
const publicIp = '203.0.113.20';

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status,
    text: async () => String(body), json: async () => body };
}

async function runFilter({ cache, interfaces = {}, query = '', override, commands, exists } = {}) {
  const requests = [];
  const commandCalls = [];
  let output;
  const fetch = async (url) => {
    requests.push(url);
    if (override) {
      const result = await override(url);
      if (result) return result;
    }
    if (url.startsWith('http://ip-api.com/')) {
      return response({ status: 'success', city: 'Test City', country: 'Test Country' });
    }
    if (url === 'https://myip.ipip.net/json') return response({ data: { ip: publicIp } });
    if (url.endsWith('/cdn-cgi/trace')) {
      const ipv6 = url.includes('6.ipcheck') || url.includes('[2606:');
      return response('ip=' + (ipv6 ? '2001:db8::20' : publicIp) + '\n');
    }
    throw new Error('Unexpected request: ' + url);
  };
  const execFile = (file, args, optionsOrCallback, maybeCallback) => {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback;
    const options = typeof optionsOrCallback === 'function' ? {} : (optionsOrCallback || {});
    commandCalls.push({ file, args: Array.from(args || []), options });
    queueMicrotask(() => {
      if (!commands) {
        callback(Object.assign(new Error(`spawn ${file} ENOENT`), { code: 'ENOENT' }));
        return;
      }
      try {
        const result = commands(file, Array.from(args || []), options);
        if (result == null) {
          callback(Object.assign(new Error(`spawn ${file} ENOENT`), { code: 'ENOENT' }));
        } else if (result instanceof Error) {
          callback(result);
        } else {
          callback(null, typeof result === 'string' ? result : JSON.stringify(result), '');
        }
      } catch (error) {
        callback(error);
      }
    });
  };
  const fsMock = {
    ...fs,
    existsSync(target) {
      if (String(target).startsWith('/Applications/')) {
        return exists ? Boolean(exists(target)) : false;
      }
      return fs.existsSync(target);
    },
  };
  const context = {
    require(name) {
      if (name === 'node:os') return { ...os, networkInterfaces: () => interfaces };
      if (name === 'node:fs') return fsMock;
      if (name === 'node:child_process') return { execFile };
      return require(name);
    },
    process: { argv: ['node', 'filter.js', query], env: { alfred_workflow_cache: cache } },
    fetch, AbortController, setTimeout, clearTimeout, Buffer,
    console: { log(value) { output = JSON.parse(value); } },
  };
  await vm.runInNewContext(source, context, { filename: 'filter.js' });
  return { output, items: output.items, requests, commandCalls };
}

function temporaryCache(t) {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcheck-test-'));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  return cache;
}

function networkError(code) {
  return new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });
}

function payload(item) {
  return JSON.parse(item.arg || '{}');
}

test('unreachable IPv6 reports the cause and keeps working IPv4 results', async (t) => {
  const result = await runFilter({ cache: temporaryCache(t), override(url) {
    if (url.includes('6.ipcheck')) throw networkError('ECONNRESET');
    if (url.includes('[2606:')) throw networkError('EHOSTUNREACH');
  } });
  const failed = result.items.filter(item => item.valid === false);
  assert.equal(failed.length, 2);
  assert.ok(failed.every(item => item.title === 'IPv6 lookup unavailable'));
  assert.ok(failed.some(item => item.subtitle.includes('EHOSTUNREACH')));
  assert.ok(failed.some(item => item.subtitle.includes('ECONNRESET')));
  assert.ok(failed.every(item => item.mods.cmd.valid === false));
  assert.equal(result.items.filter(item => item.valid && payload(item).ip === publicIp).length, 4);
});

test('interface IPv6 addresses stay local and do not consume geolocation requests', async (t) => {
  const localAddresses = Array.from({ length: 48 }, (_, i) => ({
    address: `2001:db8:1::${i + 1}`, family: 'IPv6', internal: false,
  }));
  const result = await runFilter({ cache: temporaryCache(t), interfaces: { en0: localAddresses } });
  const locals = result.items.filter(item => payload(item).source === 'en0');
  assert.equal(locals.length, 48);
  assert.ok(locals.every(item => item.subtitle.includes('Local IPv6')));
  const locations = result.requests.filter(url => url.startsWith('http://ip-api.com/'));
  assert.equal(locations.length, 2);
  assert.ok(locations.every(url => !localAddresses.some(address => url.endsWith(encodeURIComponent(address.address)))));
});

test('successful locations are reused while filtering instead of exhausting the API quota', async (t) => {
  const cache = temporaryCache(t);
  await runFilter({ cache });
  const second = await runFilter({ cache, query: 'Cloudflare IPv4' });
  assert.equal(second.requests.filter(url => url.startsWith('http://ip-api.com/')).length, 0);
  assert.equal(second.items[0].title, publicIp);
  assert.match(second.items[0].subtitle, /Test City/);
});

test('HTTP failures and malformed addresses never become copyable IP results', async (t) => {
  const result = await runFilter({ cache: temporaryCache(t), override(url) {
    if (url.includes('4.ipcheck')) return response('unavailable', 503);
    if (url.includes('1.0.0.1')) return response('ip=not-an-address\n');
    if (url.includes('6.ipcheck')) return response('ip=' + publicIp + '\n');
  } });
  for (const name of ['IPCheck.ing IPv4', 'Cloudflare IPv4', 'IPCheck.ing IPv6']) {
    const item = result.items.find(item => payload(item).source === name);
    assert.equal(item.valid, false, name);
  }
  assert.ok(result.items.some(item => item.subtitle.includes('HTTP 503')));
  assert.ok(result.items.some(item => item.subtitle.includes('expected IPv6')));
});

test('location rate limiting preserves a valid address and explains the missing location', async (t) => {
  const result = await runFilter({ cache: temporaryCache(t), override(url) {
    if (url.startsWith('http://ip-api.com/')) return response({}, 429);
  } });
  const external = result.items.filter(item => payload(item).ip === publicIp);
  assert.ok(external.every(item => item.valid));
  assert.ok(external.every(item => item.subtitle.includes('Location lookup rate limited')));
});

test('tailnet tunnel interfaces classify IPv4 CGNAT and Tailscale ULA IPv6 without geolocation', async (t) => {
  const result = await runFilter({
    cache: temporaryCache(t),
    interfaces: {
      en0: [
        { address: '100.64.10.2', family: 'IPv4', internal: false },
        { address: 'fdf6:1095:7b1b::1', family: 'IPv6', internal: false },
      ],
      utun5: [
        { address: '100.80.1.2', family: 'IPv4', internal: false },
        { address: 'fd7a:115c:a1e0::1234', family: 'IPv6', internal: false },
      ],
    },
  });
  const en0 = result.items.find(item => payload(item).ip === '100.64.10.2');
  assert.ok(en0);
  assert.match(en0.subtitle, /Local IPv4/);
  assert.ok(!result.items.some(item => payload(item).ip === 'fdf6:1095:7b1b::1'));

  const tailV4 = result.items.find(item => payload(item).ip === '100.80.1.2');
  const tailV6 = result.items.find(item => payload(item).ip === 'fd7a:115c:a1e0::1234');
  assert.ok(tailV4);
  assert.ok(tailV6);
  assert.equal(tailV4.subtitle, 'utun5 · Tailnet IPv4');
  assert.equal(tailV6.subtitle, 'utun5 · Tailnet IPv6');

  const locations = result.requests.filter(url => url.startsWith('http://ip-api.com/'));
  assert.equal(locations.length, 2);
  assert.ok(locations.every(url => !url.includes('100.80.1.2') && !url.includes('100.64.10.2') && !url.includes('fd7a')));

  const filtered = await runFilter({
    cache: temporaryCache(t),
    query: 'tailscale',
    interfaces: {
      utun5: [
        { address: '100.80.1.2', family: 'IPv4', internal: false },
        { address: 'fd7a:115c:a1e0::1234', family: 'IPv6', internal: false },
      ],
    },
  });
  assert.deepEqual(
    filtered.items.filter(item => item.valid).map(item => payload(item).ip),
    ['100.80.1.2', 'fd7a:115c:a1e0::1234'],
  );
});

test('tailscale CLI enriches interface addresses, supports app fallback, and ignores stopped state', async (t) => {
  const appBin = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
  const result = await runFilter({
    cache: temporaryCache(t),
    interfaces: {
      utun6: [{ address: '100.100.1.9', family: 'IPv4', internal: false }],
    },
    exists: (target) => target === appBin,
    commands(file, args) {
      if (file === appBin && args[0] === 'status') {
        return {
          BackendState: 'Running',
          Self: {
            DNSName: 'macbook.demo-tailnet.ts.net.',
            TailscaleIPs: ['100.100.1.9', 'fd7a:115c:a1e0::9'],
          },
        };
      }
      return null;
    },
  });

  const v4Matches = result.items.filter(item => payload(item).ip === '100.100.1.9');
  assert.equal(v4Matches.length, 1);
  assert.equal(v4Matches[0].subtitle, 'Tailscale (utun6) · Tailnet IPv4 · macbook.demo-tailnet.ts.net');

  const v6 = result.items.find(item => payload(item).ip === 'fd7a:115c:a1e0::9');
  assert.ok(v6);
  assert.equal(v6.subtitle, 'Tailscale · Tailnet IPv6 · macbook.demo-tailnet.ts.net');

  const appCall = result.commandCalls.find(call => call.file === appBin);
  assert.ok(appCall);
  assert.ok(appCall.options.env.TERM);
  assert.ok(appCall.options.env.SHLVL);

  const stopped = await runFilter({
    cache: temporaryCache(t),
    commands(file, args) {
      if (file === 'tailscale' && args[0] === 'status') {
        return {
          BackendState: 'Stopped',
          Self: { TailscaleIPs: ['100.100.1.9'] },
        };
      }
      return null;
    },
  });
  assert.ok(!stopped.items.some(item => payload(item).ip === '100.100.1.9'));
});

test('surge-cli detects userspace Tailscale policies and sorts Tailnet between local and public IPs', async (t) => {
  const result = await runFilter({
    cache: temporaryCache(t),
    interfaces: {
      en0: [
        { address: '10.24.7.172', family: 'IPv4', internal: false },
        { address: '2001:db8:1::1', family: 'IPv6', internal: false },
      ],
    },
    commands(file, args) {
      if (file !== 'surge-cli') return null;
      if (args.join(' ') === '--raw dump policy-group-sub-policies') {
        return {
          map: {
            Home: [
              { name: 'ExamplePolicy', typeDescription: 'Tailscale', isGroup: false },
              { name: 'DIRECT', typeDescription: 'DIRECT', isGroup: false },
            ],
          },
        };
      }
      if (args.join(' ') === '--raw dump policy') {
        return { proxies: ['ExamplePolicy', 'CorpMesh'] };
      }
      if (args[0] === '--raw' && args[1] === 'proxy-runtime-status' && args[2] === 'ExamplePolicy') {
        return {
          tailscale: {
            state: 'ready',
            disableIPv6: false,
            selfIPv4: '100.64.0.10',
            selfIPv6: 'fd7a:115c:a1e0::10',
            selfName: 'gateway.example.ts.net',
          },
        };
      }
      if (args[0] === '--raw' && args[1] === 'proxy-runtime-status' && args[2] === 'CorpMesh') {
        return {
          tailscale: {
            state: 'ready',
            disableIPv6: true,
            selfIPv4: '100.64.2.50',
            selfIPv6: 'fd7a:115c:a1e0::9999',
            selfName: 'corp-node.example.ts.net',
          },
        };
      }
      return null;
    },
  });

  const surgeV4 = result.items.find(item => payload(item).ip === '100.64.0.10');
  const surgeV6 = result.items.find(item => payload(item).ip === 'fd7a:115c:a1e0::10');
  const corpV4 = result.items.find(item => payload(item).ip === '100.64.2.50');
  assert.ok(surgeV4);
  assert.ok(surgeV6);
  assert.ok(corpV4);
  assert.equal(surgeV4.subtitle, 'Surge (ExamplePolicy) · Tailnet IPv4 · gateway.example.ts.net');
  assert.equal(surgeV6.subtitle, 'Surge (ExamplePolicy) · Tailnet IPv6 · gateway.example.ts.net');
  assert.equal(corpV4.subtitle, 'Surge (CorpMesh) · Tailnet IPv4 · corp-node.example.ts.net');
  assert.ok(!result.items.some(item => payload(item).ip === 'fd7a:115c:a1e0::9999'));

  const locations = result.requests.filter(url => url.startsWith('http://ip-api.com/'));
  assert.equal(locations.length, 2);

  const orderedIps = result.items.filter(item => item.valid && payload(item).ip).map(item => payload(item).ip);
  const idxLocalV4 = orderedIps.indexOf('10.24.7.172');
  const idxTailV4 = orderedIps.indexOf('100.64.0.10');
  const idxPubV4 = orderedIps.indexOf(publicIp);
  const idxLocalV6 = orderedIps.indexOf('2001:db8:1::1');
  const idxTailV6 = orderedIps.indexOf('fd7a:115c:a1e0::10');
  const idxPubV6 = orderedIps.indexOf('2001:db8::20');
  assert.ok(idxLocalV4 < idxTailV4 && idxTailV4 < idxPubV4);
  assert.ok(idxPubV4 < idxLocalV6 && idxLocalV6 < idxTailV6 && idxTailV6 < idxPubV6);
});

test('non-running CLI errors stop cleanly without probing app fallbacks or extra Surge commands', async (t) => {
  const surgeApp = '/Applications/Surge.app/Contents/Applications/surge-cli';
  const tailscaleApp = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
  const result = await runFilter({
    cache: temporaryCache(t),
    exists: (target) => target === surgeApp || target === tailscaleApp,
    commands(file) {
      if (file === 'surge-cli' || file === 'tailscale') {
        return Object.assign(new Error('not running'), { code: 1 });
      }
      throw new Error(`Unexpected fallback call: ${file}`);
    },
  });
  assert.deepEqual(result.commandCalls.map(call => call.file).sort(), ['surge-cli', 'tailscale']);
});

test('Alfred 6 metadata uses native fit icon resizing, strictmods, skipknowledge, and loose-reload cache', async (t) => {
  const fakePng = Buffer.alloc(128, 0x42);
  const result = await runFilter({
    cache: temporaryCache(t),
    override(url) {
      if (url.startsWith('http://ip-api.com/')) {
        return response({ status: 'success', city: 'Tokyo', country: 'Japan', countryCode: 'JP' });
      }
      if (url === 'https://flagcdn.com/w640/jp.png') {
        return { ok: true, status: 200, arrayBuffer: async () => fakePng };
      }
    },
  });
  assert.equal(result.output.skipknowledge, true);
  assert.equal(result.output.strictmods, true);
  assert.equal(result.output.iconresize, 'fit');
  assert.deepEqual(result.output.cache, { seconds: 10, loosereload: true });
  const cf = result.items.find(item => payload(item).source === 'Cloudflare IPv4');
  assert.equal(cf.icon.resize, 'fit');
  assert.match(cf.icon.path, /raw-640\/jp\.png$/);
  assert.ok(cf.match.includes(publicIp));

  const filtered = await runFilter({ cache: temporaryCache(t), query: 'Cloudflare' });
  assert.equal(filtered.output.cache, undefined);
});
