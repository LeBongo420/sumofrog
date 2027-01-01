#!/usr/bin/env node
"use strict";
// Headless-Chrome behaviour checks for the hidden devnet browser miner (docs/mine/).
// Serves docs/ on 127.0.0.1 and mocks every RPC call inside the page, so nothing leaves this machine.
// Needs google-chrome (or chromium) and Node 22+ (global WebSocket). Skips with exit 0 if Chrome is missing.
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const DOCS = path.join(ROOT, "docs");
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const GOOD_PAYOUT = "8cqARCZNuV88arQ76NmLeb1QBFxoiGqD3YAWFmdw3eDu";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
let passed = 0;
function ok(name, cond) {
  if (!cond) { console.error("FAIL " + name); process.exitCode = 1; throw new Error(name); }
  passed++;
  console.log("OK browser: " + name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  for (const c of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const r = spawnSync("which", [c], { encoding: "utf8" });
    if (r.status === 0) return r.stdout.trim();
  }
  return null;
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".png": "image/png", ".css": "text/css" };
function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split("?")[0]);
      if (p.endsWith("/")) p += "index.html";
      const f = path.join(DOCS, p);
      if (!f.startsWith(DOCS) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });
}

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) { const { res, rej } = this.pending.get(m.id); this.pending.delete(m.id);
        if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    this.ws.send(JSON.stringify(msg));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
}

// Installed before any page script. Mocks fetch for RPC calls and records dialogs.
const MOCK = "(async () => {})();\n(() => {\n    const cfg = __CFG__;\n    window.__rpcCalls = [];\n    window.__logHistory = [];\n    new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) { if (n.nodeType === 1 && n.tagName === 'LI' && n.parentNode && n.parentNode.id === 'activity') window.__logHistory.push(n.textContent); } }).observe(document, { childList: true, subtree: true });\n    window.__dialogs = [];\nwindow.__approvalSeen = [];\n    (() => { const start = () => { const ar = document.getElementById('approval-result'); if (!ar) return; new MutationObserver(() => { if (!ar.hidden && ar.textContent) window.__approvalSeen.push(ar.textContent); }).observe(ar, { attributes: true, childList: true, subtree: true, characterData: true }); }; if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start(); })();\n        if (cfg.userAgent) Object.defineProperty(navigator, \"userAgent\", { get() { return cfg.userAgent; } });\n    if (cfg.maxTouchPoints !== undefined) Object.defineProperty(navigator, \"maxTouchPoints\", { get() { return cfg.maxTouchPoints; } });\n\n    if (cfg.noLocks) Object.defineProperty(navigator, \"locks\", { value: undefined, configurable: true }); else { const L = navigator.locks; if (L) { const req = L.request.bind(L); window.__lockNames = []; L.request = (name, ...rest) => { window.__lockNames.push(name); return req(name, ...rest); }; } } window.__opened = [];\n    if (cfg.breakStorage) {\n      Object.defineProperty(window, \"localStorage\", { get() { throw new DOMException(\"blocked\", \"SecurityError\"); } });\n    } else if (!sessionStorage.getItem(\"__seeded\")) {\n      if (!cfg.keepStorage) localStorage.clear();\n      for (const [k, v] of Object.entries(cfg.storage || {})) localStorage.setItem(k, v);\n      sessionStorage.setItem(\"__seeded\", \"1\");\n    }\n    window.confirm = (msg) => { window.__dialogs.push({ type: \"confirm\", msg: String(msg) }); return cfg.confirmAnswer !== false; };\n    window.alert = (msg) => { window.__dialogs.push({ type: \"alert\", msg: String(msg) }); };\n    window.open = (url, target, features) => { window.__opened.push({ url, target, features }); return null; };\n    const reply = (result) => Promise.resolve(new Response(JSON.stringify({ jsonrpc: \"2.0\", id: 1, result }), { status: 200, headers: { \"Content-Type\": \"application/json\" } }));\n    window.fetch = (url, opts) => {\n      if (!opts || !opts.body) return Promise.reject(new Error(\"unexpected fetch \" + url));\n      const body = JSON.parse(opts.body);\n      window.__rpcCalls.push({ url: String(url), method: body.method, params: body.params });\n      if (body.method === \"simulateTransaction\" && cfg.simErr) return reply({ value: { err: cfg.simErr, logs: [] } });\n      switch (body.method) {\n        case \"getGenesisHash\": return reply(String(url).includes(\"mainnet\") ? cfg.mainnetHash : cfg.devnetHash);\n        case \"getBalance\": return cfg.balanceFails ? Promise.reject(new Error(\"offline\")) : reply({ value: cfg.feeLamports });\n        case \"getAccountInfo\": if (cfg.ataMissingFor && body.params[0] === cfg.ataMissingFor) return reply({ value: null }); if (cfg.ataMissingFor && body.params[0] !== cfg.configAddr) return reply({ value: { data: [\"\", \"base64\"], owner: \"x\", lamports: 1, executable: false } }); return reply({ value: cfg.configB64 ? { data: [cfg.configB64, \"base64\"], owner: \"x\", lamports: 1, executable: false } : null });\n        case \"getSignaturesForAddress\": if (cfg.feed === \"error\") return Promise.resolve(new Response(\"rate limited\", { status: 429 })); if (cfg.feed === \"empty\") return reply([]); if (cfg.feedSigs) return reply(cfg.feedSigs); return reply(null);\n        case \"getTransaction\": if (cfg.feedTxs && Object.prototype.hasOwnProperty.call(cfg.feedTxs, body.params[0])) return reply(cfg.feedTxs[body.params[0]]); return reply(null);\n        case \"getTokenAccountBalance\": return Promise.reject(new Error(\"no token account\"));\n        case \"getLatestBlockhash\": return reply({ value: { blockhash: \"11111111111111111111111111111111\", lastValidBlockHeight: 1 } });\n        case \"getBlockHeight\": return reply(1);\n        case \"isBlockhashValid\": return reply({ context: { slot: 1 }, value: true });\n        case \"sendTransaction\": return reply(\"5\".repeat(64));\n        case \"getSignatureStatuses\": return reply({ value: [cfg.sweepStatus || null] });\n        default: return reply(null);\n      }\n    };\n})();\n";
// Mock Wallet Standard wallets, registered before any page script runs.
// mode: "late" registers by dispatching wallet-standard:register-wallet after load (wallet loads after the app);
//       otherwise the wallet listens for wallet-standard:app-ready (wallet loaded first).
// sign: "ok" signs with the mock key, "reject" throws a user-rejection error, "tamper" signs a changed message,
//       "unsigned" returns the transaction without a signature.
function walletMockScript(wcfg) {
  const body = [
    "(() => {",
    "  const wc = " + JSON.stringify(wcfg) + ";",
    "  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';",
    "  const b58 = (bytes) => { let n = 0n; for (const b of bytes) n = n * 256n + BigInt(b); let s = ''; while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; } for (const b of bytes) { if (b === 0) s = '1' + s; else break; } return s || '1'; };",
    "  const PKCS8 = Uint8Array.from([0x30,0x2e,0x02,0x01,0x00,0x30,0x05,0x06,0x03,0x2b,0x65,0x70,0x04,0x22,0x04,0x20]);",
    "  const keys = {};",
    "  async function keyFor(seedByte) {",
    "    if (keys[seedByte]) return keys[seedByte];",
    "    const seed = new Uint8Array(32).fill(seedByte);",
    "    const der = new Uint8Array(48); der.set(PKCS8); der.set(seed, 16);",
    "    const priv = await crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign']);",
    "    keys[seedByte] = { priv };",
    "    return keys[seedByte];",
    "  }",
    "  window.__wallet = { signRequests: [], connectCalls: 0, disconnectCalls: 0 };",
    "  function makeAccount(seedByte, chains) {",
    "    const pub = Uint8Array.from(wc.pubkeys[seedByte]);",
    "    return { address: b58(pub), publicKey: pub, chains, features: ['solana:signTransaction'], label: 'mock ' + seedByte, _seed: seedByte };",
    "  }",
    "  function makeWallet(spec) {",
    "    const listeners = [];",
    "    const w = {",
    "      version: '1.0.0', name: spec.name, icon: spec.icon === undefined ? 'data:image/png;base64,iVBORw0KGgo=' : spec.icon, chains: spec.chains, accounts: [],",
    "      features: {",
    "        'standard:connect': { version: '1.0.0', connect: async (input) => { window.__wallet.connectCalls++; (window.__wallet.connectInputs = window.__wallet.connectInputs || []).push(input === undefined ? null : JSON.parse(JSON.stringify(input)));\n            if (spec.connect === 'reject') { const e = new Error('User rejected the request.'); e.code = 4001; throw e; }\n            if (spec.connect === 'error') throw new Error('Wallet exploded');\n            if (spec.connect === 'hold') { await new Promise((r) => { (window.__wallet.releaseConnect = window.__wallet.releaseConnect || []).push(r); }); }\n            if (spec.connect === 'silent-empty' && input && input.silent) return { accounts: [] };\n            w.accounts = [makeAccount(spec.seed, spec.accountChains || spec.chains)];\n            if (spec.badAddress) w.accounts = [{ ...w.accounts[0], address: spec.badAddress, publicKey: undefined }];\n            if (spec.mismatch) w.accounts = [{ ...w.accounts[0], address: b58(Uint8Array.from(wc.pubkeys[2])) }];\n            return { accounts: w.accounts }; } },",
    "        'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy'], signTransaction: async (...inputs) => {",
    "          const out = [];",
    "          for (const inp of inputs) {",
    "            const tx = new Uint8Array(inp.transaction);",
    "            window.__wallet.signRequests.push({ chain: inp.chain, address: inp.account && inp.account.address, tx: Array.from(tx), keys: Object.keys(inp) });",
    "            if (wc.sign === 'hold') { window.__wallet.holding = (window.__wallet.holding || 0) + 1; await new Promise((r) => { (window.__wallet.held = window.__wallet.held || []).push(r); }); }\n            if (wc.sign === 'reject') { const e = new Error('User rejected the request.'); e.code = 4001; throw e; }\n            if (wc.sign === 'closed') { throw new Error('User closed the modal'); }\n            if (wc.sign === 'timeout') { const e = new Error('The operation timed out'); e.name = 'TimeoutError'; throw e; }",
    "            if (wc.sign === 'unsigned') { out.push({ signedTransaction: tx }); continue; }",
    "            const n = tx[0];",
    "            const msgStart = 1 + 64 * n;",
    "            let msg = tx.slice(msgStart);",
    "            if (wc.sign === 'tamper') { msg = msg.slice(); msg[msg.length - 1] ^= 1; }",
    "            const k = await keyFor(inp.account._seed || spec.seed);",
    "            const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, k.priv, msg));",
    "            const signed = new Uint8Array(1 + 64 * n + msg.length);",
    "            signed[0] = n; signed.set(sig, 1); signed.set(msg, 1 + 64 * n);",
    "            out.push({ signedTransaction: signed });",
    "          }",
    "          return out;",
    "        } },",
    "      },",
    "    };",
    "    if (spec.noSign) delete w.features['solana:signTransaction'];\n    if (spec.disconnect !== false) w.features['standard:disconnect'] = { version: '1.0.0', disconnect: async () => { window.__wallet.disconnectCalls++; w.accounts = []; } };",
    "    if (spec.events !== false) w.features['standard:events'] = { version: '1.0.0', on: (ev, fn) => { if (ev === 'change') listeners.push(fn); return () => {}; } };",
    "    w.__emit = (props) => { for (const fn of listeners) fn(props); };",
    "    w.__account = (seedByte) => makeAccount(seedByte, spec.chains);",
    "    window.__walletObj = window.__walletObj || {};",
    "    window.__walletObj[spec.name] = w;",
    "    return w;",
    "  }",
    "  const wallets = wc.wallets.map(makeWallet);\n  if (wc.duplicate) { const full = makeWallet(wc.wallets[0]); wallets.push(full); if (wc.wallets[0].name === 'Backpack') window.__backpackWalletStandardImpl = full; }",
    "  const registerAll = (api) => { for (const w of wallets) api.register(w); };",
    "  if (wc.mode === 'late') {",
    "    window.addEventListener('load', () => setTimeout(() => {",
    "      window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: registerAll }));",
    "    }, 50));",
    "  } else {",
    "    window.addEventListener('wallet-standard:app-ready', (e) => registerAll(e.detail));",
    "  }",
    "})();",
  ].join("\n");
  return body;
}

const FEED_TEST_TIMING = "(() => {\n  const cfg = __CFG__;\n  let value;\n  Object.defineProperty(window, \"SumoBlocks\", {\n    configurable: true,\n    get() { return value; },\n    set(v) {\n      value = v;\n      if (v && v.FEED_TIMING) Object.assign(v.FEED_TIMING, { start: 0, spacing: cfg.feedSpacing || 5, backoff: 5 });\n    }\n  });\n})();";
function mockScript(cfg) { return FEED_TEST_TIMING.replace("__CFG__", () => JSON.stringify(cfg)) + "\n" + MOCK.replace("__CFG__", () => JSON.stringify(cfg)); }

async function main() {
  const chrome = findChrome();
  if (!chrome) { console.log("SKIP browser miner behaviour checks: Chrome/Chromium not found"); return; }
  const srv = await serve();
  const port = srv.address().port;
  const dbg = 9400 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "sumo-mine-chrome-"));
  const proc = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run",
    "--remote-debugging-port=" + dbg, "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore" });
  let version = null;
  for (let i = 0; i < 60 && !version; i++) {
    try { version = await (await fetch("http://127.0.0.1:" + dbg + "/json/version")).json(); } catch (_) { await sleep(250); }
  }
  if (!version) throw new Error("Chrome DevTools did not start");
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  const cdp = new CDP(ws);

  async function openPage(cfg) {
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const s = (m, p) => cdp.send(m, p, sessionId);
    await s("Page.enable");
    await s("Runtime.enable");
    const base = { devnetHash: DEVNET, mainnetHash: MAINNET, feeLamports: 0 };
    await s("Page.addScriptToEvaluateOnNewDocument", { source: mockScript(Object.assign(base, cfg || {})) });
    if (cfg && cfg.walletMock) await s("Page.addScriptToEvaluateOnNewDocument", { source: walletMockScript(cfg.walletMock) });
    await s("Page.navigate", { url: "http://127.0.0.1:" + port + (cfg.path || "/") });
    const ev = async (expr) => {
      const r = await s("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error("eval failed: " + JSON.stringify((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
      return r.result.value;
    };
    for (let i = 0; i < 80; i++) {
      const ready = await ev("!!document.getElementById('activity') && [...document.querySelectorAll('#activity li')].some(li => /BOOT|ERROR/.test(li.textContent))");
      if (ready) break;
      await sleep(150);
    }
    await sleep(300);
    return { ev, send: s, close: () => cdp.send("Target.closeTarget", { targetId }) };
  }
  // Every line ever logged (recorded by a MutationObserver), so lines that scrolled out of the 80-line list still count.
  const logs = (p) => p.ev("(window.__logHistory || []).join('\\n')");
  const countLog = (p, re) => p.ev("(window.__logHistory || []).filter(t => " + re + ".test(t)).length");
  const calls = (p) => p.ev("window.__rpcCalls");

  try {
    {
      // Lazy fee wallet: a clean page load must not generate a temporary fee wallet until the user opens the backup section.
      const p = await openPage({ feeLamports: 1500000000 });
      ok("clean load does not create temporary fee wallet", (await p.ev("localStorage.getItem('sumo.mine.fee_sk')")) === null);
      ok("primary button is Connect when disconnected", (await p.ev("!document.getElementById('btn-connect-main').hidden && document.getElementById('btn-start').hidden && document.getElementById('btn-stop').hidden")) === true);
      // Settings modal opens and closes cleanly
      await p.ev("document.getElementById('btn-settings').click()");
      ok("settings button opens settings modal", (await p.ev("document.getElementById('settings-backdrop').hidden")) === false);
      await p.ev("document.getElementById('btn-settings-close').click()");
      ok("settings Close closes modal", (await p.ev("document.getElementById('settings-backdrop').hidden")) === true);
      // Activity & stats toggles
      await p.ev("document.getElementById('btn-toggle-activity').click()");
      ok("Show activity opens activity drawer", (await p.ev("!document.getElementById('panel-activity').hidden && document.getElementById('btn-toggle-activity').getAttribute('aria-pressed') === 'true'")) === true);
      await p.ev("document.getElementById('btn-toggle-stats').click()");
      ok("Show stats opens stats drawer", (await p.ev("!document.getElementById('panel-stats').hidden && document.getElementById('btn-toggle-stats').getAttribute('aria-pressed') === 'true'")) === true);
      // Opening the temporary wallet backup creates the fee wallet and fetches its SOL balance even with no payout saved
      await p.ev("document.getElementById('temp-wallet').open = true; document.getElementById('temp-wallet').dispatchEvent(new Event('toggle'))");
      await sleep(500);
      const fee = await p.ev("document.getElementById('fee-sol').textContent + '|' + document.getElementById('fee-sol').dataset.lamports");
      ok("fee wallet SOL shown with no payout saved (" + fee + ")", fee === "1.5 SOL|1500000000");
      ok("fee balance fetched with no payout saved", (await calls(p)).some((c) => c.method === "getBalance"));
      await p.ev("document.getElementById('btn-forget').click()");
      await sleep(400);
      const d = await p.ev("window.__dialogs");
      ok("forget warns about leftover SOL with no payout saved", d.length === 1 && /1\.5 SOL/.test(d[0].msg) && /may be lost/.test(d[0].msg));
      await p.close();
    }
    {
      const p = await openPage({ feeLamports: 0 });
      await p.ev("document.getElementById('temp-wallet').open = true; document.getElementById('temp-wallet').dispatchEvent(new Event('toggle'))"); await sleep(500);
      await p.ev("delete document.getElementById('fee-sol').dataset.lamports; window.__rpcCalls.length = 0; document.getElementById('btn-forget').click()");
      await sleep(400);
      ok("forget refetches an unknown fee balance", (await calls(p)).some((c) => c.method === "getBalance"));
      const d = await p.ev("window.__dialogs");
      ok("forget with zero balance asks the plain question", d.length === 1 && /^Forget this temporary fee wallet/.test(d[0].msg));
      await p.close();
    }
    {
      const p = await openPage({ balanceFails: true });
      await p.ev("document.getElementById('temp-wallet').open = true; document.getElementById('temp-wallet').dispatchEvent(new Event('toggle'))"); await sleep(500);
      await p.ev("document.getElementById('btn-forget').click()");
      await sleep(500);
      const d = await p.ev("window.__dialogs");
      ok("forget warns when the fee balance is still unknown", d.length === 1 && /could not be checked/.test(d[0].msg) && /may be lost/.test(d[0].msg));
      await p.close();
    }
    {
      const p = await openPage({});
      await p.ev("document.getElementById('rpc-input').value = 'https://api.mainnet-beta.solana.com'; document.getElementById('btn-rpc-save').click()");
      await sleep(400);
      const d = await p.ev("window.__dialogs");
      ok("mainnet custom RPC refused on save", d.some((x) => x.type === "alert" && /not Solana devnet/.test(x.msg)));
      ok("mainnet custom RPC not stored", (await p.ev("localStorage.getItem('sumo.mine.rpc')")) === null);
      await p.ev("window.__dialogs.length = 0; document.getElementById('rpc-input').value = 'https://devnet.example.com/rpc'; document.getElementById('btn-rpc-save').click()");
      await sleep(400);
      ok("devnet custom RPC saved after genesis check", (await p.ev("localStorage.getItem('sumo.mine.rpc')")) === "https://devnet.example.com/rpc");
      ok("save checked getGenesisHash", (await calls(p)).some((c) => c.method === "getGenesisHash" && c.url.includes("devnet.example.com")));
      await p.close();
    }
    {
      const p = await openPage({ storage: { "sumo.mine.rpc": "https://api.mainnet-beta.solana.com", "sumo.mine.payout": GOOD_PAYOUT }, feeLamports: 2000000000 });
      const l = await logs(p);
      ok("saved mainnet RPC rejected on load", /Saved custom RPC rejected/.test(l));
      ok("saved mainnet RPC removed from storage", (await p.ev("localStorage.getItem('sumo.mine.rpc')")) === null);
      await p.close();
    }
    {
      const p = await openPage({ storage: { "sumo.mine.rpc": "https://rpc.example.com/x", "sumo.mine.payout": GOOD_PAYOUT }, devnetHash: MAINNET, feeLamports: 2000000000 });
      await p.ev("document.getElementById('btn-start').disabled = false; document.getElementById('btn-start').click()");
      await sleep(500);
      let l = await logs(p);
      ok("mining blocked when RPC is not devnet", /Mining blocked: .*not Solana devnet/.test(l));
      ok("no workers started on non-devnet RPC", (await p.ev("document.getElementById('btn-stop').disabled")) === true);
      await p.ev("window.__rpcCalls.length = 0; document.getElementById('btn-sweep').click()");
      await sleep(500);
      l = await logs(p);
      ok("sweep blocked when RPC is not devnet", /Sweep blocked: .*not Solana devnet/.test(l));
      ok("sweep sent nothing on non-devnet RPC", !(await calls(p)).some((c) => c.method === "sendTransaction"));
      await p.close();
    }
    {
      const p = await openPage({ storage: { "sumo.mine.payout": GOOD_PAYOUT }, feeLamports: 2000000000,
        sweepStatus: { confirmationStatus: "confirmed", err: null } });
      await p.ev("document.getElementById('btn-sweep').click()");
      for (let i = 0; i < 40; i++) { if (/Confirmed .* SOL/.test(await logs(p))) break; await sleep(250); }
      const l = await logs(p);
      ok("sweep logs submitted, waiting for confirmation", /Submitted, waiting for confirmation/.test(l));
      ok("sweep logs confirmed only after status check", /SWEEP Confirmed/.test(l) && (await calls(p)).some((c) => c.method === "getSignatureStatuses"));
      ok("sweep never logs bare Sent", !/SWEEP Sent/.test(l));
      await p.close();
    }
    {
      const p = await openPage({ storage: { "sumo.mine.payout": GOOD_PAYOUT }, feeLamports: 2000000000,
        sweepStatus: { confirmationStatus: "confirmed", err: { InstructionError: [0, "x"] } } });
      await p.ev("document.getElementById('btn-sweep').click()");
      for (let i = 0; i < 40; i++) { if (/Sweep failed on-chain/.test(await logs(p))) break; await sleep(250); }
      const l = await logs(p);
      ok("sweep reports on-chain failure", /Sweep failed on-chain/.test(l) && !/SWEEP Confirmed/.test(l));
      await p.close();
    }
    {
      const p = await openPage({ storage: { "sumo.mine.payout": TOKEN_2022 } });
      ok("restored Token-2022 payout cleared", (await p.ev("localStorage.getItem('sumo.mine.payout')")) === null);
      ok("restored bad payout not shown as saved", (await p.ev("document.getElementById('payout-saved').hidden")) === true);
      ok("restored bad payout logged", /saved payout address was not valid/i.test(await logs(p)));
      await p.ev("document.getElementById('payout-input').value = '" + TOKEN_2022 + "'; document.getElementById('btn-payout-check').click()");
      for (let i = 0; i < 40; i++) {
        if ((await p.ev("document.getElementById('payout-error').style.display")) === "block") break;
        await sleep(100);
      }
      ok("Token-2022 rejected in the payout form", (await p.ev("document.getElementById('payout-error').style.display")) === "block");
      await p.close();
    }
    {
      const p = await openPage({ storage: { "sumo.mine.payout": GOOD_PAYOUT } });
      ok("restored valid payout kept", (await p.ev("document.getElementById('payout-saved-addr').textContent")) === GOOD_PAYOUT);
      await p.close();
    }
    {
      const p = await openPage({ breakStorage: true });
      const l = await logs(p);
      ok("page boots when localStorage throws", /BOOT/.test(l) && /storage is unavailable/.test(l));
      await p.close();
    }
    {
      const p = await openPage({ storage: { "sumo.mine.payout": GOOD_PAYOUT }, feeLamports: 2000000000,
        sweepStatus: { confirmationStatus: "confirmed", err: null } });
      await p.ev("document.getElementById('btn-faucet').click()");
      const opened = await p.ev("window.__opened");
      ok("faucet opened with noopener,noreferrer", opened.length === 1 && /noopener/.test(opened[0].features) && /noreferrer/.test(opened[0].features));
      await p.ev("document.getElementById('btn-sweep').click()");
      for (let i = 0; i < 40; i++) { if (await p.ev("document.querySelectorAll('#activity a').length > 0")) break; await sleep(250); }
      const rels = await p.ev("[...document.querySelectorAll('#activity a')].map(a => a.rel + '|' + a.target)");
      ok("explorer links use rel=noopener noreferrer", rels.length > 0 && rels.every((r) => r === "noopener noreferrer|_blank"));
      const ext = await p.ev("[...document.querySelectorAll('a[target=_blank]')].every(a => /noopener/.test(a.rel) && /noreferrer/.test(a.rel))");
      ok("all new-tab links use noopener noreferrer", ext === true);
      await p.close();
    }

    // ---------------- connected wallet (Wallet Standard) ----------------
    const PUBKEYS = await (async () => {
      const out = {};
      for (const i of [1, 2]) {
        const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, i)]);
        const priv = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
        const pub = crypto.createPublicKey(priv).export({ format: "der", type: "spki" });
        out[i] = Array.from(pub.subarray(pub.length - 32));
      }
      return out;
    })();
    const S = (() => { const sha = require(path.join(DOCS, "mine", "sha256.js")); global.sha256 = sha.sha256; return require(path.join(DOCS, "mine", "solana.js")); })();
    const ADDR1 = S.b58encode(Uint8Array.from(PUBKEYS[1]));
    const ADDR2 = S.b58encode(Uint8Array.from(PUBKEYS[2]));
    const PROGRAM = "6h1PqXArg2Ap1CJdR1hXXWhqSrzkeboqi5cx1y44NvTW";
    const CONFIG = "AjCSGvVNV2FcDxGjMQbc2QEuJMx144XpuivkDX4e4Pad";
    const MINT = "7VNZhAWFCKjrZVKcbU2sXxT5mNAbzYh8qmtD7HfePabR";
    function configB64(blocks) {
      const b = Buffer.alloc(226);
      Buffer.from([155, 12, 170, 224, 30, 250, 204, 130]).copy(b, 0);
      let o = 8 + 32 + 32 + 2 + 32;
      b.writeBigUInt64LE(0xFFFFFFFFFFFFFFFFn, o); o += 8;
      b.writeBigUInt64LE(1000000000n, o); o += 8;
      b.writeBigUInt64LE(1000n, o); o += 8;
      b.writeBigUInt64LE(10n, o); o += 8;
      o += 8;
      b.writeBigUInt64LE(1000000000000n, o); o += 8;
      b.writeBigUInt64LE(BigInt(blocks), o);
      return b.toString("base64");
    }
    const DEV = ["solana:devnet", "solana:mainnet"];
    const phantom = (extra) => Object.assign({ name: "Mock Phantom", chains: DEV, seed: 1 }, extra || {});
    const miningCfg = (walletMock, extra) => Object.assign({ configB64: configB64(78), feeLamports: 2000000000,
      sweepStatus: { confirmationStatus: "confirmed", err: null }, walletMock }, extra || {});
    const waitFor = async (p, expr, ms = 15000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { if (await p.ev(expr)) return true; await sleep(200); }
      return false;
    };
    const openChooser = async (p, which) => {
      await p.ev("document.getElementById(" + JSON.stringify(which || "btn-connect-main") + ").click()");
      await sleep(150);
    };
    const clickConnect = async (p, name) => {
      if (await p.ev("document.getElementById('wallet-chooser-backdrop').hidden")) await openChooser(p);
      await p.ev("(() => { const r = [...document.querySelectorAll('#wallet-chooser-list .wc-row')].find(r => r.getAttribute('data-wallet-name') === " + JSON.stringify(name) + "); if (!r) throw new Error('no chooser row for ' + " + JSON.stringify(name) + "); r.querySelector('.wc-row-main').click(); })()");
      await sleep(500);
    };
    // Detected wallet rows in the chooser (opens it if needed, then closes it again).
    const buttons = async (p) => {
      const wasClosed = await p.ev("document.getElementById('wallet-chooser-backdrop').hidden");
      if (wasClosed) await openChooser(p);
      const names = await p.ev("[...document.querySelectorAll('#wallet-chooser-list .wc-row')].filter(r => [...r.querySelectorAll('.wc-tag')].some(t => t.textContent === 'Detected')).map(r => r.getAttribute('data-wallet-name'))");
      if (wasClosed) { await p.ev("document.getElementById('btn-wallet-chooser-close').click()"); await sleep(100); }
      return names;
    };
    const chooserRows = (p) => p.ev("[...document.querySelectorAll('#wallet-chooser-list .wc-row')].map(r => ({ name: r.getAttribute('data-wallet-name'), text: r.textContent.replace(/\\s+/g, ' ').trim(), href: (r.querySelector('a') || {}).href || null, rel: (r.querySelector('a') || {}).rel || null, disabled: !!(r.querySelector('button') || {}).disabled, img: (r.querySelector('img') || {}).src ? r.querySelector('img').src.slice(0, 11) : null }))");

    {
      const p = await openPage({});
      ok("no wallet: the long instruction list is gone", (await p.ev("!document.getElementById('wallet-help')")) === true);
      ok("no wallet: the 'Look for wallets again' button is gone", (await p.ev("!document.getElementById('btn-wallet-detect') && !/Look for wallets again/.test(document.body.textContent)")) === true);
      ok("header has a Connect button at the top right", (await p.ev("(() => { const b = document.getElementById('btn-connect-header'); if (!b || b.textContent !== 'Connect') return false; const r = b.getBoundingClientRect(); return r.left > window.innerWidth / 2 && !!b.closest('header'); })()")) === true);
      ok("main panel has a Connect button", (await p.ev("document.getElementById('btn-connect-main').textContent")) === "Connect");
      ok("chooser is closed on load", (await p.ev("document.getElementById('wallet-chooser-backdrop').hidden")) === true);
      await openChooser(p);
      ok("main Connect opens the chooser", (await p.ev("document.getElementById('wallet-chooser-backdrop').hidden")) === false);
      ok("chooser is a modal dialog", (await p.ev("(() => { const d = document.getElementById('wallet-chooser'); return d.getAttribute('role') === 'dialog' && d.getAttribute('aria-modal') === 'true'; })()")) === true);
      let rows = await chooserRows(p);
      ok("no wallet: chooser lists Phantom, Solflare and Backpack with Install links", JSON.stringify(rows.map(r => r.name + ':' + (r.text.includes('Install') ? 'Install' : '?'))) === JSON.stringify(["Phantom:Install", "Solflare:Install", "Backpack:Install"]));
      ok("install links go to the official download pages with noopener noreferrer",
        rows[0].href === "https://phantom.com/download" && rows[1].href === "https://solflare.com/download" && rows[2].href === "https://backpack.app/download"
        && rows.every(r => r.rel === "noopener noreferrer"));
      ok("undetected wallets use a neutral letter tile, no remote icon", rows.every(r => r.img === null) && (await p.ev("document.querySelector('#wallet-chooser-list .wc-letter').textContent")) === "P");
      ok("chooser help is one short line", (await p.ev("document.getElementById('wallet-chooser-help').textContent")) === "Devnet only: switch your wallet to devnet or testnet mode before mining.");
      ok("focus starts inside the chooser", (await p.ev("document.getElementById('wallet-chooser').contains(document.activeElement)")) === true);
      await p.ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))");
      ok("Tab keeps focus inside the chooser", (await p.ev("document.getElementById('wallet-chooser').contains(document.activeElement)")) === true);
      await p.ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
      await sleep(100);
      ok("Escape closes the chooser", (await p.ev("document.getElementById('wallet-chooser-backdrop').hidden")) === true);
      ok("focus returns to the main Connect button", (await p.ev("document.activeElement && document.activeElement.id")) === "btn-connect-main");
      await openChooser(p, "btn-connect-header");
      ok("header Connect opens the chooser", (await p.ev("document.getElementById('wallet-chooser-backdrop').hidden")) === false);
      await p.ev("document.getElementById('btn-wallet-chooser-close').click()");
      ok("Close button closes the chooser", (await p.ev("document.getElementById('wallet-chooser-backdrop').hidden")) === true);
      ok("focus returns to the header Connect button", (await p.ev("document.activeElement && document.activeElement.id")) === "btn-connect-header");
      await openChooser(p);
      await p.ev("document.getElementById('wallet-chooser-backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))");
      ok("backdrop click closes the chooser", (await p.ev("document.getElementById('wallet-chooser-backdrop').hidden")) === true);
      ok("no wallet: no detected rows", (await buttons(p)).length === 0);
      ok("mine card heading is Mine", (await p.ev("document.getElementById('mine-title').textContent")) === "Mine");
      ok("temporary wallet section is collapsed by default", (await p.ev("document.getElementById('temp-wallet').open")) === false);
      ok("temporary wallet section has the requested summary",
        (await p.ev("document.querySelector('#temp-wallet > summary').textContent")) === "Temporary browser wallet (backup)");
      ok("temporary wallet section still holds payout, fee wallet, sweep and forget",
        await p.ev("['payout-input','fee-addr','btn-sweep','btn-forget','btn-copy-fee'].every(id => document.getElementById('temp-wallet').contains(document.getElementById(id)))"));
      ok("page tells people the wallet asks to approve each block won",
        /approve each block you win/.test(await p.ev("document.getElementById('step-wallet').textContent")));
      ok("start asks to connect a wallet first", /Connect a wallet/.test(await p.ev("document.getElementById('start-reason').textContent")));
      await p.close();
    }
    {
      const p = await openPage({ walletMock: { pubkeys: PUBKEYS, wallets: [phantom()] } });
      ok("wallet registered through wallet-standard:app-ready is listed", JSON.stringify(await buttons(p)) === JSON.stringify(["Mock Phantom"]));
      await openChooser(p);
      const rows = await chooserRows(p);
      ok("detected wallet is first with a Detected tag", rows[0].name === "Mock Phantom" && /Detected/.test(rows[0].text));
      ok("other known wallets are listed under More wallets", (await p.ev("[...document.querySelectorAll('#wallet-chooser-list .wc-section')].map(e => e.textContent).join()")) === "More wallets"
        && JSON.stringify(rows.slice(1).map(r => r.name)) === JSON.stringify(["Phantom", "Solflare", "Backpack"]));
      await p.ev("document.getElementById('btn-wallet-chooser-close').click()");
      await p.close();
    }
    {
      const p = await openPage({ walletMock: { pubkeys: PUBKEYS, mode: "late", wallets: [phantom({ name: "Mock Solflare" })] } });
      await sleep(400);
      ok("wallet registered later through wallet-standard:register-wallet is listed", JSON.stringify(await buttons(p)) === JSON.stringify(["Mock Solflare"]));
      await p.close();
    }
    {
      const p = await openPage({ walletMock: { pubkeys: PUBKEYS, wallets: [
        { name: "Mainnet Only", chains: ["solana:mainnet"], seed: 2 },
        { name: "No Sign", chains: DEV, seed: 2, },
      ] } });
      // "No Sign" still has signTransaction in this mock; check the devnet filter here.
      await openChooser(p);
      const list = await p.ev("document.getElementById('wallet-chooser-list').textContent");
      const rows = await chooserRows(p);
      ok("wallet without solana:devnet cannot be picked", rows.find(r => r.name === "Mainnet Only").disabled === true);
      ok("wallet without solana:devnet is explained in text", /\[NOT AVAILABLE\] Mainnet Only was found but does not support Solana devnet/.test(list));
      await p.close();
    }
    {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }));
      await clickConnect(p, "Mock Phantom");
      ok("connect calls standard:connect", (await p.ev("window.__wallet.connectCalls")) === 1);
      ok("connected panel shown with [CONNECTED] text", (await p.ev("document.getElementById('wallet-connected').hidden")) === false
        && (await p.ev("document.getElementById('wallet-state').textContent")) === "[CONNECTED]");
      ok("connected address shown", (await p.ev("document.getElementById('wallet-addr').textContent")) === ADDR1);
      ok("rewards go to the connected address by default", (await p.ev("document.getElementById('wallet-reward').textContent")) === ADDR1);
      ok("connected wallet devnet SOL shown", (await p.ev("document.getElementById('wallet-sol').textContent")) === "2 SOL");
      ok("wallet summary shows connected wallet", /Mock Phantom/.test(await p.ev("document.getElementById('wallet-summary').textContent")));
      ok("block reward computed live from chain state", (await p.ev("document.getElementById('block-reward').textContent")) === "1 SUMO");
      ok("start enabled once connected and funded", (await p.ev("document.getElementById('btn-start').disabled")) === false);

      await p.ev("window.__rpcCalls.length = 0; document.getElementById('btn-start').click()");
      const asked = await waitFor(p, "window.__wallet.signRequests.length > 0");
      ok("winning guess asks the connected wallet to sign", asked);
      ok("hashing paused while waiting for approval", /Waiting for wallet approval|Submitting|Not mining|Mining/.test(await p.ev("document.getElementById('status-badge').textContent")));
      const reqs = await p.ev("window.__wallet.signRequests");
      const req = reqs[0];
      ok("sign request uses chain solana:devnet", req.chain === "solana:devnet");
      ok("sign request account is the connected wallet", req.address === ADDR1);
      const tx = Uint8Array.from(req.tx);
      const parts = S.splitTransaction(tx);
      ok("wallet is asked to sign an unsigned transaction (empty signature slot)", parts.signatures.length === 1 && parts.signatures[0].every((b) => b === 0));
      const msg = Buffer.from(parts.message);
      const nKeys = msg[3];
      const keys = [];
      for (let i = 0; i < nKeys; i++) keys.push(S.b58encode(msg.subarray(4 + 32 * i, 4 + 32 * (i + 1))));
      ok("fee payer (account 0) is the connected wallet", keys[0] === ADDR1);
      ok("message needs exactly one signature", msg[0] === 1);
      const ata = S.associatedTokenAddress(ADDR1, MINT).addressStr;
      for (const k of [ADDR1, CONFIG, MINT, ata, PROGRAM]) ok("transaction includes " + k.slice(0, 6) + "…", keys.includes(k));
      let o = 4 + 32 * nKeys + 32;
      const nIx = msg[o]; o += 1;
      ok("transaction has exactly three instructions: compute unit limit, compute unit price, mine_to", nIx === 3);
      const CB = "ComputeBudget111111111111111111111111111111";
      ok("ComputeBudget program is in the account keys", keys.includes(CB));
      const cbProg = msg[o]; o += 1;
      const cbAcc = msg[o]; o += 1;
      const cbLen = msg[o]; o += 1;
      const cbData = msg.subarray(o, o + cbLen); o += cbLen;
      ok("first instruction is ComputeBudget SetComputeUnitLimit 100,000 with no accounts",
        keys[cbProg] === CB && cbAcc === 0 && cbLen === 5 && cbData[0] === 2 && cbData.readUInt32LE(1) === 100000);
      const cpProg = msg[o]; o += 1;
      const cpAcc = msg[o]; o += 1;
      const cpLen = msg[o]; o += 1;
      const cpData = msg.subarray(o, o + cpLen); o += cpLen;
      ok("second instruction is ComputeBudget SetComputeUnitPrice 1,000 micro-lamports with no accounts",
        keys[cpProg] === CB && cpAcc === 0 && cpLen === 9 && cpData[0] === 3 && cpData.readBigUInt64LE(1) === 1000n);
      const progIdx = msg[o]; o += 1;
      const nAcc = msg[o]; o += 1;
      const accIdx = Array.from(msg.subarray(o, o + nAcc)); o += nAcc;
      const dLen = msg[o]; o += 1;
      const data = msg.subarray(o, o + dLen);
      ok("instruction program is the $SUMO program", keys[progIdx] === PROGRAM);
      ok("mine_to discriminator", Buffer.from(data.subarray(0, 8)).equals(Buffer.from([190, 115, 82, 206, 226, 21, 147, 187])));
      ok("mine_to data is discriminator + 32-byte challenge + 8-byte guess #", dLen === 48);
      const expectAccounts = [ADDR1, ADDR1, CONFIG, MINT, ata, S.TOKEN_PROGRAM, S.ATA_PROGRAM, S.SYSTEM_PROGRAM];
      ok("mine_to account order: miner/fee payer, payout, config, mint, payout ATA, token, ATA, system",
        nAcc === 8 && JSON.stringify(accIdx.map((i) => keys[i])) === JSON.stringify(expectAccounts));
      const done = await waitFor(p, "(window.__logHistory || []).some(t => /Block confirmed/.test(t))");
      const l = await logs(p);
      ok("wallet-signed win is sent and confirmed", done);
      const rc = await calls(p);
      const sends = rc.filter((c) => c.method === "sendTransaction");
      ok("win sent with sendTransaction", sends.length >= 1);
      ok("every RPC call went to the devnet RPC", rc.length > 0 && rc.every((c) => c.url === "https://api.devnet.solana.com"));
      ok("devnet genesis checked before submitting the win", rc.some((c) => c.method === "getGenesisHash"));
      const sentTx = S.splitTransaction(S.b64decode(sends[0].params[0]));
      ok("sent transaction carries the wallet's signature", !sentTx.signatures[0].every((b) => b === 0));
      ok("sent transaction message is the one the wallet was asked to sign", Buffer.from(sentTx.message).equals(msg));
      ok("wallet signature verifies for the connected wallet", await S.verify(sentTx.message, sentTx.signatures[0], S.b58decode(ADDR1)));
      ok("send waited for confirmation", rc.some((c) => c.method === "getSignatureStatuses"));
      ok("log says guess #", /Winning guess #\d+ found/.test(l));
      const carried = await waitFor(p, "window.__wallet.signRequests.length >= 2 && document.getElementById('btn-stop').disabled === false", 10000);
      ok("mining carries on after a confirmed block (next win asks for approval again)", carried);
      await p.ev("document.getElementById('btn-stop').click()");
      await sleep(300);

      // account change through standard:events
      await p.ev("window.__walletObj['Mock Phantom'].__emit({ accounts: [window.__walletObj['Mock Phantom'].__account(2)] })");
      await sleep(400);
      ok("account change switches the connected address", (await p.ev("document.getElementById('wallet-addr').textContent")) === ADDR2);
      ok("account change logged", /Wallet account changed/.test(await logs(p)));
      // account change to nothing = disconnected
      await p.ev("window.__walletObj['Mock Phantom'].__emit({ accounts: [] })");
      await sleep(400);
      ok("empty accounts change disconnects", (await p.ev("document.getElementById('wallet-connected').hidden")) === true);
      await p.close();
    }
    {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, sign: "reject", wallets: [phantom()] }));
      await clickConnect(p, "Mock Phantom");
      await p.ev("document.getElementById('btn-start').click()");
      const rejected = await waitFor(p, "(window.__logHistory || []).some(t => /rejected the wallet approval/.test(t))");
      ok("rejected approval is logged plainly", rejected && /You rejected the wallet approval, so this block wasn't claimed\. Nothing was sent\. Still mining/.test(await logs(p)));
      ok("rejected approval is shown on the page", (await p.ev("window.__approvalSeen || []")).includes("You rejected the wallet approval, so this block wasn't claimed. Nothing was sent. Still mining…"));
      ok("nothing sent after a rejection", !(await calls(p)).some((c) => c.method === "sendTransaction"));
      const again = await waitFor(p, "window.__wallet.signRequests.length >= 2", 10000);
      ok("mining carries on after a rejection (next win asks again)", again);
      await p.ev("document.getElementById('btn-stop').click()");
      await p.close();
    }
    {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }, { simErr: { InstructionError: [0, { Custom: 6002 }] } }));
      await clickConnect(p, "Mock Phantom");
      await p.ev("document.getElementById('btn-start').click()");
      const stale = await waitFor(p, "(window.__logHistory || []).some(t => /is stale/.test(t))");
      ok("stale win (program rejected it) is logged plainly", stale && /Carrying on mining/.test(await logs(p)));
      ok("stale win never asks the wallet to approve", (await p.ev("window.__wallet.signRequests.length")) === 0);
      ok("stale win sends nothing", !(await calls(p)).some((c) => c.method === "sendTransaction"));
      await sleep(1500);
      ok("mining carries on after a stale win", (await p.ev("document.getElementById('btn-stop').disabled")) === false);
      await p.ev("document.getElementById('btn-stop').click()");
      await p.close();
    }
    {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, sign: "tamper", wallets: [phantom()] }));
      await clickConnect(p, "Mock Phantom");
      await p.ev("document.getElementById('btn-start').click()");
      const bad = await waitFor(p, "(window.__logHistory || []).some(t => /wallet changed the transaction/.test(t))");
      ok("wallet that changes the transaction is refused", bad);
      ok("changed transaction is not sent", !(await calls(p)).some((c) => c.method === "sendTransaction"));
      await p.ev("document.getElementById('btn-stop').click()");
      await p.close();
    }
    {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, sign: "unsigned", wallets: [phantom()] }));
      await clickConnect(p, "Mock Phantom");
      await p.ev("document.getElementById('btn-start').click()");
      const bad = await waitFor(p, "(window.__logHistory || []).some(t => /did not sign the transaction/.test(t))");
      ok("wallet that returns an unsigned transaction is refused", bad);
      ok("unsigned transaction is not sent", !(await calls(p)).some((c) => c.method === "sendTransaction"));
      await p.ev("document.getElementById('btn-stop').click()");
      await p.close();
    }
    {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }, { feeLamports: 1000 }));
      await clickConnect(p, "Mock Phantom");
      ok("low connected balance disables Start", (await p.ev("document.getElementById('btn-start').disabled")) === true);
      ok("low connected balance explains and points to the faucet", /needs a little devnet SOL/.test(await p.ev("document.getElementById('start-reason').textContent"))
        && (await p.ev("document.getElementById('wallet-low').hidden")) === false);
      await p.ev("document.getElementById('btn-start').disabled = false; window.__rpcCalls.length = 0; document.getElementById('btn-start').click()");
      await sleep(800);
      ok("start re-checks the connected balance and does not mine when too low", /Mining not started: the connected wallet has/.test(await logs(p))
        && (await p.ev("document.getElementById('btn-stop').disabled")) === true);
      await p.ev("document.getElementById('btn-wallet-faucet').click()");
      const opened = await p.ev("window.__opened");
      ok("connected-wallet faucet opens with noopener,noreferrer", opened.length === 1 && /faucet\.solana\.com/.test(opened[0].url) && /noopener/.test(opened[0].features) && /noreferrer/.test(opened[0].features));
      await p.close();
    }
    {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }));
      await clickConnect(p, "Mock Phantom");
      await p.ev("document.getElementById('btn-start').click()");
      await waitFor(p, "window.__wallet.signRequests.length > 0");
      await p.ev("document.getElementById('btn-wallet-disconnect').click()");
      await sleep(500);
      ok("disconnect calls standard:disconnect", (await p.ev("window.__wallet.disconnectCalls")) === 1);
      ok("disconnect hides the connected panel", (await p.ev("document.getElementById('wallet-connected').hidden")) === true);
      ok("disconnect stops mining", (await p.ev("document.getElementById('btn-stop').disabled")) === true);
      ok("disconnect logged", /Disconnected Mock Phantom/.test(await logs(p)));
      await p.close();
    }
    {
      // Connected mode must still refuse a non-devnet RPC.
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }, { storage: { "sumo.mine.rpc": "https://rpc.example.com/x" }, devnetHash: MAINNET }));
      await clickConnect(p, "Mock Phantom");
      await p.ev("document.getElementById('btn-start').disabled = false; document.getElementById('btn-start').click()");
      await sleep(600);
      ok("connected-wallet mining blocked when RPC is not devnet", /Mining blocked: .*not Solana devnet/.test(await logs(p)));
      ok("no wallet approval requested on non-devnet RPC", (await p.ev("window.__wallet.signRequests.length")) === 0);
      await p.close();
    }
    {
      // Single-flight: hold the wallet approval open while every thread would otherwise keep finding wins.
      {
        const p = await openPage(miningCfg({ pubkeys: PUBKEYS, sign: "hold", wallets: [phantom()] }));
        await clickConnect(p, "Mock Phantom");
        await p.ev("document.getElementById('thread-range').value = document.getElementById('thread-range').max; document.getElementById('btn-start').click()");
        const asked = await waitFor(p, "window.__wallet.signRequests.length > 0");
        ok("held approval: first win asks the wallet once", asked);
        await sleep(2500);
        ok("held approval: only one approval request while it is open", (await p.ev("window.__wallet.signRequests.length")) === 1);
        ok("held approval: only one 'found' line while it is open", (await countLog(p, "/Winning guess #\\d+ found/")) === 1);
        ok("held approval: status says waiting for wallet approval", (await p.ev("document.getElementById('status-badge').textContent")) === "Waiting for wallet approval");
        ok("held approval: nothing sent before approval", !(await calls(p)).some((c) => c.method === "sendTransaction"));
        await p.ev("window.__wallet.held.splice(0).forEach(r => r())");
        const sent = await waitFor(p, "window.__rpcCalls.some(c => c.method === 'sendTransaction')");
        ok("held approval: released approval is sent", sent);
        await sleep(300);
        ok("held approval: exactly one send for the one win", (await calls(p)).filter((c) => c.method === "sendTransaction").length === 1);
        await p.ev("document.getElementById('btn-stop').click()");
        await p.close();
      }
      // Single-flight in temporary-wallet mode: several threads at easiest difficulty, exactly one submission.
      {
        const p = await openPage(miningCfg(undefined, { storage: { "sumo.mine.payout": GOOD_PAYOUT } }));
        await p.ev("document.getElementById('thread-range').value = document.getElementById('thread-range').max; document.getElementById('btn-start').click()");
        const sent = await waitFor(p, "window.__rpcCalls.some(c => c.method === 'sendTransaction')");
        ok("temporary-wallet mode submits a win", sent);
        await sleep(2500);
        ok("temporary-wallet mode sends exactly one win when several threads win at once", (await calls(p)).filter((c) => c.method === "sendTransaction").length === 1);
        ok("temporary-wallet mode logs exactly one 'found' line", (await countLog(p, "/Winning guess #\\d+ found/")) === 1);
        await p.close();
      }
      // A saved temporary-wallet payout does not override the connected wallet, and the temp flow still works when disconnected.
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }, { storage: { "sumo.mine.payout": GOOD_PAYOUT } }));
      ok("with a saved payout and no connection, mode is the temporary wallet", /temporary browser wallet/.test(await p.ev("document.getElementById('mode-note').textContent")));
      await clickConnect(p, "Mock Phantom");
      ok("connecting switches to connected-wallet mode", /Mock Phantom/.test(await p.ev("document.getElementById('wallet-summary').textContent")));
      await p.close();
    }



    // ---------------- Jupiter-style chooser: outcomes, header menu, last used, duplicates, icons ----------------
    const statusText = (p) => p.ev("(() => { const s = document.getElementById('wallet-chooser-status'); return s.hidden ? '' : s.textContent; })()");
    {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom({ connect: 'hold' })] }));
      await openChooser(p);
      await p.ev("[...document.querySelectorAll('#wallet-chooser-list .wc-row-main')][0].click()");
      await sleep(300);
      ok("chooser shows [CONNECTING] while the wallet approval is open", /^\[CONNECTING\] Approve the connection in Mock Phantom/.test(await statusText(p)));
      await p.ev("(window.__wallet.releaseConnect || []).forEach(r => r())");
      await sleep(600);
      ok("chooser closes after a successful connect", (await p.ev("document.getElementById('wallet-chooser-backdrop').hidden")) === true);
      ok("header button shows the shortened address after connecting", (await p.ev("document.getElementById('btn-connect-header').textContent")) === ADDR1.slice(0, 4) + "…" + ADDR1.slice(-4));
      ok("main Connect button is hidden once connected", (await p.ev("document.getElementById('btn-connect-main').hidden")) === true);
      await p.ev("document.getElementById('btn-connect-header').click()");
      ok("clicking the address opens a menu with Copy address and Disconnect",
        (await p.ev("!document.getElementById('wallet-menu').hidden")) === true
        && JSON.stringify(await p.ev("[...document.querySelectorAll('#wallet-menu button')].map(b => b.textContent)")) === JSON.stringify(["Copy address", "Disconnect"]));
      await p.ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
      ok("Escape closes the wallet menu", (await p.ev("document.getElementById('wallet-menu').hidden")) === true);
      await p.ev("document.getElementById('btn-connect-header').click(); document.getElementById('btn-wallet-menu-disconnect').click()");
      await sleep(400);
      ok("menu Disconnect disconnects the wallet", (await p.ev("document.getElementById('wallet-connected').hidden")) === true
        && (await p.ev("document.getElementById('btn-connect-header').textContent")) === "Connect");
      ok("last used wallet name is remembered", (await p.ev("localStorage.getItem('sumo.wallet.lastUsed')")) === "Mock Phantom");
      await p.close();
    }
    {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom({ connect: 'reject' })] }));
      await clickConnect(p, "Mock Phantom");
      ok("rejected connection shows [CANCELLED] inside the chooser", (await p.ev("document.getElementById('wallet-chooser-backdrop').hidden")) === false
        && /^\[CANCELLED\] Connection cancelled in the wallet/.test(await statusText(p)));
      ok("rejected connection leaves the wallet disconnected", (await p.ev("document.getElementById('wallet-connected').hidden")) === true);
      await p.close();
    }
    {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom({ connect: 'error' })] }));
      await clickConnect(p, "Mock Phantom");
      ok("wallet error shows [ERROR] inside the chooser", /^\[ERROR\] Could not connect: Wallet exploded/.test(await statusText(p)));
      await p.close();
    }
    {
      const p = await openPage({ walletMock: { pubkeys: PUBKEYS, wallets: [
        { name: "Phantom", chains: DEV, seed: 1, noSign: true },
        { name: "Backpack", chains: ['sui:mainnet'], seed: 2, noSign: true },
      ] } });
      await openChooser(p);
      const rows = await chooserRows(p);
      const ph = rows.find(r => r.name === "Phantom");
      ok("detected wallet that cannot sign is listed, disabled, with the reason", ph && ph.disabled && /\[NOT AVAILABLE\] Phantom was found but cannot sign Solana transactions/.test(ph.text));
      ok("a detected wallet that cannot sign is not also offered as Install", rows.filter(r => r.name === "Phantom").length === 1);
      ok("non-Solana wallet registrations (Backpack Sui) are ignored", !rows.some(r => r.name === "Backpack" && /Detected/.test(r.text)));
      await p.close();
    }
    {
      const p = await openPage({ walletMock: { pubkeys: PUBKEYS, duplicate: true, wallets: [phantom({ name: "Backpack" })] } });
      ok("two usable Backpack wallets are both listed despite the Backpack global", JSON.stringify(await buttons(p)) === JSON.stringify(["Backpack", "Backpack"]));
      await p.close();
    }
    {
      const p = await openPage({ walletMock: { pubkeys: PUBKEYS, wallets: [phantom({ icon: "https://evil.example/icon.png" })] } });
      await openChooser(p);
      ok("a wallet icon that is not a data:image URL is not loaded", (await p.ev("!document.querySelector('#wallet-chooser-list img')")) === true);
      await p.close();
    }
    {
      const p = await openPage({ walletMock: { pubkeys: PUBKEYS, wallets: [phantom()] } });
      await openChooser(p);
      ok("a data:image wallet icon is shown", (await p.ev("(document.querySelector('#wallet-chooser-list img') || {}).src || ''")) === "data:image/png;base64,iVBORw0KGgo=");
      await p.close();
    }
    {
      // Last used + silent reconnect on reload.
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }));
      await clickConnect(p, "Mock Phantom");
      ok("connect stores the last used wallet", (await p.ev("localStorage.getItem('sumo.wallet.lastUsed')")) === "Mock Phantom");
      await p.ev("sessionStorage.setItem('__seeded', '1'); location.reload()");
      await sleep(2500);
      const inputs = await p.ev("window.__wallet.connectInputs");
      ok("reload silently reconnects the last used wallet with { silent: true }", Array.isArray(inputs) && inputs.length === 1 && inputs[0] && inputs[0].silent === true);
      ok("silent reconnect restores the connected wallet", (await p.ev("document.getElementById('wallet-connected').hidden")) === false);
      await p.ev("document.getElementById('btn-wallet-disconnect').click()");
      await sleep(400);
      await p.ev("location.reload()");
      await sleep(2500);
      ok("after the user disconnects, reload does not reconnect silently", (await p.ev("window.__wallet.connectCalls")) === 0
        && (await p.ev("document.getElementById('wallet-connected').hidden")) === true);
      await openChooser(p);
      ok("last used wallet is tagged Last used in the chooser", /Last used/.test((await chooserRows(p)).find(r => r.name === "Mock Phantom").text));
      await p.close();
    }

    {
      // Late-loading wallet reconnects silently, only to the remembered wallet.
      const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Mock Solflare" },
        walletMock: { pubkeys: PUBKEYS, mode: "late", wallets: [phantom(), phantom({ name: "Mock Solflare", seed: 2 })] } });
      await waitFor(p, "!document.getElementById('wallet-connected').hidden");
      const inputs = await p.ev("window.__wallet.connectInputs");
      ok("late detected last used wallet reconnects silently", inputs && inputs.length === 1 && inputs[0] && inputs[0].silent === true
        && (await p.ev("document.getElementById('wallet-addr').textContent")) === ADDR2);
      ok("silent reconnect opens no chooser or dialog", (await p.ev("document.getElementById('wallet-chooser-backdrop').hidden && window.__dialogs.length === 0")) === true);
      await p.close();
    }
    {
      const p = await openPage({ walletMock: { pubkeys: PUBKEYS, wallets: [phantom()] } });
      ok("first visit does not connect a wallet automatically", (await p.ev("window.__wallet.connectCalls")) === 0);
      await p.close();
    }
    const silentFailures = [
      { label: "no previously authorized account", spec: phantom({ connect: "silent-empty" }), calls: 1 },
      { label: "wallet error", spec: phantom({ connect: "error" }), calls: 1 },
      { label: "wallet rejection", spec: phantom({ connect: "reject" }), calls: 1 },
      { label: "Token-2022 payout", spec: phantom({ badAddress: TOKEN_2022 }), calls: 1 },
      // The browser stores the full 64-byte Solana secret key: 32-byte seed followed by the public key.
      { label: "temporary fee wallet payout", spec: phantom(), calls: 1, feeAddress: ADDR1, storage: { "sumo.mine.feeSecret": Buffer.concat([Buffer.alloc(32, 1), Buffer.from(PUBKEYS[1])]).toString("hex") } },
      { label: "mismatched account", spec: phantom({ mismatch: true }), calls: 1 },
      { label: "no devnet account", spec: phantom({ accountChains: ["solana:mainnet"] }), calls: 1 },
      { label: "wallet without devnet", spec: phantom({ chains: ["solana:mainnet"] }), calls: 0 },
      { label: "user previously disconnected", spec: phantom(), calls: 0, storage: { "sumo.wallet.noAutoReconnect": "1" } },
    ];
    for (const f of silentFailures) {
      const p = await openPage({ storage: Object.assign({ "sumo.wallet.lastUsed": "Mock Phantom" }, f.storage || {}),
        walletMock: { pubkeys: PUBKEYS, wallets: [f.spec] } });
      await sleep(200);
      const state = await p.ev("({ inputs: window.__wallet.connectInputs || [], disconnected: document.getElementById('wallet-connected').hidden, chooserClosed: document.getElementById('wallet-chooser-backdrop').hidden, error: document.getElementById('wallet-error').textContent, dialogs: window.__dialogs.length, header: document.getElementById('btn-connect-header').textContent })");
      ok("silent reconnect fails quietly: " + f.label,
        state.inputs.length === f.calls && state.inputs.every(i => i && i.silent === true)
        && state.disconnected && state.chooserClosed && state.error === "" && state.dialogs === 0 && state.header === "Connect"
        && (!f.feeAddress || (await p.ev("document.getElementById('fee-addr').textContent")) === f.feeAddress));
      await p.close();
    }
    {
      // Disconnect chosen elsewhere while a silent reconnect is pending wins.
      const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Mock Phantom" },
        walletMock: { pubkeys: PUBKEYS, wallets: [phantom({ connect: "hold" })] } });
      await waitFor(p, "(window.__wallet.releaseConnect || []).length === 1");
      await p.ev("SumoWalletUI.markDisconnectedByUser(); window.__wallet.releaseConnect.forEach(r => r()); true");
      await sleep(400);
      ok("disconnect during pending silent reconnect prevents connection",
        (await p.ev("document.getElementById('wallet-connected').hidden && localStorage.getItem('sumo.wallet.noAutoReconnect') === '1'")) === true);
      await p.close();
    }
    {
      // A stuck silent reconnect must not block a manual connection; its late reply is ignored.
      const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Mock Phantom" },
        walletMock: { pubkeys: PUBKEYS, wallets: [
          phantom({ connect: "hold" }), phantom({ name: "Mock Solflare", seed: 2, connect: "hold" })
        ] } });
      await waitFor(p, "(window.__wallet.releaseConnect || []).length === 1");
      await clickConnect(p, "Mock Solflare");
      await p.ev("window.__wallet.releaseConnect[1](); true");
      await waitFor(p, "!document.getElementById('wallet-connected').hidden");
      await p.ev("window.__wallet.releaseConnect[0](); true");
      await sleep(400);
      ok("manual connection takes over from a stuck silent reconnect",
        (await p.ev("document.getElementById('wallet-addr').textContent")) === ADDR2
        && (await p.ev("localStorage.getItem('sumo.wallet.lastUsed')")) === "Mock Solflare");
      // Manual reconnect after an explicit disconnect turns silent reconnect back on.
      await p.ev("document.getElementById('btn-wallet-disconnect').click()");
      await sleep(200);
      ok("disconnect remembers the user's choice", (await p.ev("localStorage.getItem('sumo.wallet.noAutoReconnect')")) === "1");
      await clickConnect(p, "Mock Solflare");
      await p.ev("window.__wallet.releaseConnect[2](); true");
      await waitFor(p, "!document.getElementById('wallet-connected').hidden");
      ok("manual connection after disconnect enables reconnect again", (await p.ev("localStorage.getItem('sumo.wallet.noAutoReconnect')")) === null);
      await p.close();
    }

    // Phone "Open in app" deep links.
    for (const device of [
      { name: "iPhone", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148" },
      { name: "Android", userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36" },
      { name: "iPad", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Safari/605.1.15", maxTouchPoints: 5 },
    ]) {
      const p = await openPage({ userAgent: device.userAgent, maxTouchPoints: device.maxTouchPoints || 0 });
      await p.ev("history.replaceState(null, '', location.pathname + '?from=test&x=a%20b#details'); true");
      await openChooser(p, "btn-connect-header");
      const rows = await chooserRows(p);
      const target = await p.ev("location.href.split('#')[0]");
      const origin = await p.ev("location.origin");
      const expected = {
        Phantom: "https://phantom.com/ul/browse/",
        Solflare: "https://solflare.com/ul/v1/browse/",
        Backpack: "https://backpack.app/ul/v1/browse/",
      };
      ok(device.name + ": chooser offers Open in app for Phantom, Solflare and Backpack",
        rows.length === 3 && rows.every(r => expected[r.name] && /Open in app/.test(r.text) && !/Install/.test(r.text)));
      ok(device.name + ": deep links encode the current page and referrer",
        rows.every(r => r.href === expected[r.name] + encodeURIComponent(target) + "?ref=" + encodeURIComponent(origin)));
      ok(device.name + ": deep links open safely in a new tab",
        rows.every(r => r.rel === "noopener noreferrer")
        && (await p.ev("[...document.querySelectorAll('#wallet-chooser-list a')].every(a => a.target === '_blank')")) === true);
      await p.close();
    }
    {
      const p = await openPage({ userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) Mobile",
        walletMock: { pubkeys: PUBKEYS, wallets: [phantom({ name: "Phantom" })] } });
      await openChooser(p, "btn-connect-header");
      const rows = await chooserRows(p);
      ok("phone: a detected wallet connects directly instead of showing Open in app",
        rows[0].name === "Phantom" && !rows[0].href && /Detected/.test(rows[0].text)
        && rows.filter(r => r.name === "Phantom").length === 1
        && rows.slice(1).length === 2 && rows.slice(1).every(r => /Open in app/.test(r.text)));
      await p.close();
    }
    {
      const p = await openPage({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0" });
      await openChooser(p, "btn-connect-header");
      const rows = await chooserRows(p);
      ok("desktop: missing wallets show install links, not phone deep links",
        JSON.stringify(rows.map(r => r.href)) === JSON.stringify([
          "https://phantom.com/download", "https://solflare.com/download", "https://backpack.app/download"])
        && rows.every(r => /Install/.test(r.text) && !/Open in app/.test(r.text)));
      await p.close();
    }

    // ---------------- regression checks for the second Connect wallet review ----------------
    async function reviewPage(mode, extra) {
      const walletMock = { pubkeys: PUBKEYS, sign: "hold", wallets: [phantom()] };
      const p = await openPage(miningCfg(walletMock, Object.assign(mode === "temp" ? { storage: { "sumo.mine.payout": GOOD_PAYOUT } } : {}, extra || {})));
      await p.ev("(async () => {})()");
      await p.ev("(" + function () {
        const ctl = window.__ctl = { hold: null, held: false, waiters: [], responses: {}, workers: [], checks: [], built: [] };
        const W = window.Worker;
        window.Worker = class extends W {
          constructor(...args) { super(...args); ctl.workers.push(this); }
          postMessage(m, ...rest) { (this.__sent = this.__sent || []).push(m.type); return super.postMessage(m, ...rest); }
        };
        const originalFetch = window.fetch;
        window.fetch = async (url, opts) => {
          const b = JSON.parse(opts.body);
          if (ctl.hold === b.method) {
            ctl.held = true;
            await new Promise((r) => ctl.waiters.push(r));
          }
          if (Object.prototype.hasOwnProperty.call(ctl.responses, b.method)) {
            window.__rpcCalls.push({ url: String(url), method: b.method, params: b.params });
            return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: ctl.responses[b.method] }), { status: 200 });
          }
          return originalFetch(url, opts);
        };
        const api = window.SumoSolana;
        const build = api.buildUnsignedMineToTx;
        api.buildUnsignedMineToTx = function (...args) {
          const result = build(...args);
          ctl.built.push({ result, bytes: Array.from(result.bytes) });
          return result;
        };
        const check = api.checkWalletSignedTx;
        api.checkWalletSignedTx = function (...args) {
          ctl.checks.push({ original: args[0], bytes: Array.from(args[0]) });
          return check(...args);
        };
        ctl.inputs = [];
        const w = window.__walletObj["Mock Phantom"];
        const f = w.features["solana:signTransaction"];
        const sign = f.signTransaction;
        ctl.sign = sign;
        f.signTransaction = function (...inputs) {
          for (const inp of inputs) ctl.inputs.push(inp.transaction);
          return ctl.sign(...inputs);
        };
        return true;
      }.toString() + ")()");
      if (mode === "wallet") await clickConnect(p, "Mock Phantom");
      return p;
    }
    const click = (p, id) => p.ev("document.getElementById(" + JSON.stringify(id) + ").click()");
    const sends = async (p) => (await calls(p)).filter((c) => c.method === "sendTransaction").length;
    const approvals = (p) => p.ev("window.__wallet.signRequests.length");
    const hasLog = (p, re) => waitFor(p, "window.__logHistory.some(t => " + re + ".test(t))", 10000);
    const releaseHeld = (p) => p.ev("window.__ctl.hold = null; window.__ctl.held = false; window.__ctl.waiters.splice(0).forEach(r => r()); true");
    const releaseApproval = (p) => p.ev("(() => { const r = (window.__wallet.held || []).shift(); if (r) r(); return true; })()");
    const hold = (p, method) => p.ev("window.__ctl.hold = " + JSON.stringify(method) + "; window.__ctl.held = false; true");
    const start = async (p) => {
      await p.ev("document.getElementById('thread-range').value = '1'; document.getElementById('btn-start').click()");
    };
    const forceStart = (p) => p.ev("(() => { const b = document.getElementById('btn-start'); b.disabled = false; b.dispatchEvent(new MouseEvent('click')); b.disabled = true; for (const w of window.__ctl.workers) if (w.onmessage) w.onmessage({data:{type:'found',guess:'1'}}); return true; })()");
    const changedConfig = (blocks) => {
      const b = Buffer.from(configB64(blocks), "base64");
      b[8 + 32 + 32 + 2] = 1;
      return { value: { data: [b.toString("base64"), "base64"], owner: "x", lamports: 1, executable: false } };
    };
    async function stopAndClose(p) {
      await click(p, "btn-stop");
      await p.close();
    }

    {
      // An active approval stays single-flight. Stop abandons it; its late reply must not affect a new run.
      const p = await reviewPage("wallet", { storage: { "sumo.mine.payout": GOOD_PAYOUT } });
      await start(p);
      ok("review: wallet approval opened", await waitFor(p, "window.__wallet.signRequests.length === 1"));
      await forceStart(p);
      await p.ev("document.getElementById('btn-start').disabled = true; true");
      await sleep(400);
      ok("review: duplicate start or win during an active approval opens no second approval", (await approvals(p)) === 1);
      await click(p, "btn-stop");
      ok("review: Start is available after Stop cancels a pending wallet approval",
        await p.ev("!document.getElementById('btn-start').disabled"));
      await click(p, "btn-wallet-disconnect");
      await sleep(200);
      ok("review: disconnecting after cancellation starts nothing",
        (await sends(p)) === 0 && (await p.ev("window.__ctl.workers.length")) === 1 && (await countLog(p, "/Winning guess #\\d+ found/")) === 1);
      await clickConnect(p, "Mock Phantom");
      await start(p);
      ok("review: a new run can ask for approval before the earlier one finishes", await waitFor(p, "window.__wallet.signRequests.length === 2"));
      await releaseApproval(p);
      ok("review: earlier approval is discarded after Stop", await hasLog(p, "/Nothing was sent|Win not sent/"));
      await sleep(300);
      ok("review: earlier approval finishing keeps the new run active",
        await p.ev("document.getElementById('btn-start').disabled && !document.getElementById('btn-stop').disabled"));
      ok("review: stopped approval sent nothing", (await sends(p)) === 0);
      await stopAndClose(p);
    }
    {
      // Temporary-wallet submission pending: stop, connect a wallet and try to restart.
      const p = await reviewPage("temp");
      await hold(p, "simulateTransaction");
      await start(p);
      ok("review: temporary-wallet submission held", await waitFor(p, "window.__ctl.held"));
      ok("review: Start disabled during temporary-wallet submission", await p.ev("document.getElementById('btn-start').disabled"));
      ok("review: Stop can cancel a pending temporary-wallet submission", await p.ev("!document.getElementById('btn-stop').disabled"));
      await click(p, "btn-stop");
      await clickConnect(p, "Mock Phantom");
      await start(p);
      await sleep(400);
      ok("review: restart waits on the new run's own held request", (await p.ev("window.__ctl.waiters.length")) === 2);
      await p.ev("window.__ctl.waiters.shift()(); true"); // finish only the cancelled request
      await sleep(300);
      ok("review: cancelled temporary submission sends nothing and opens no approval",
        (await sends(p)) === 0 && (await approvals(p)) === 0 && (await p.ev("window.__ctl.workers.length")) === 2);
      ok("review: stopped temporary submission logs that it was not sent", await hasLog(p, "/Win not sent/"));
      ok("review: cancelled temporary submission does not release the new run",
        await p.ev("document.getElementById('btn-start').disabled && !document.getElementById('btn-stop').disabled"));
      ok("review: stopped temporary submission never sends", (await sends(p)) === 0 && (await approvals(p)) === 0);
      await releaseHeld(p);
      ok("review: new run after cancelled temporary submission opens one approval", await waitFor(p, "window.__wallet.signRequests.length === 1"));
      await stopAndClose(p);
    }
    {
      // Switching mode without pressing Stop also cancels the unsent temporary-wallet win.
      const p = await reviewPage("temp");
      await hold(p, "simulateTransaction");
      await start(p);
      await waitFor(p, "window.__ctl.held");
      await clickConnect(p, "Mock Phantom");
      ok("review: connecting a wallet cancels the pending temporary-wallet session", await p.ev("document.getElementById('btn-stop').disabled"));
      await releaseHeld(p);
      await hasLog(p, "/Win not sent/");
      ok("review: mode switch cancelled the temporary-wallet send", (await sends(p)) === 0);
      await p.close();
    }
    {
      // An already-sent win keeps the lock until confirmation finishes.
      const p = await reviewPage("wallet");
      await start(p);
      await waitFor(p, "window.__wallet.signRequests.length === 1");
      await hold(p, "getSignatureStatuses");
      await releaseApproval(p);
      ok("review: approved win reaches confirmation", await waitFor(p, "window.__ctl.held"));
      await click(p, "btn-stop");
      await forceStart(p);
      await sleep(400);
      ok("review: stop during confirmation does not allow a second submission",
        (await sends(p)) === 1 && (await approvals(p)) === 1 && (await p.ev("window.__ctl.workers.length")) === 1);
      await releaseHeld(p);
      ok("review: lock released after confirmation", await waitFor(p, "!document.getElementById('btn-start').disabled"));
      await p.close();
    }

    // Stop, disconnect or change account during the final devnet check, in both modes.
    for (const scenario of [
      { mode: "wallet", action: "stop" },
      { mode: "wallet", action: "disconnect" },
      { mode: "wallet", action: "account" },
      { mode: "temp", action: "stop" },
      { mode: "temp", action: "connect" },
      { mode: "temp", action: "payout" },
    ]) {
      const p = await reviewPage(scenario.mode);
      if (scenario.mode === "wallet") {
        await start(p);
        await waitFor(p, "window.__wallet.signRequests.length === 1");
        await hold(p, "getGenesisHash");
        await releaseApproval(p);
      } else {
        await hold(p, "simulateTransaction");
        await start(p);
        await waitFor(p, "window.__ctl.held");
        await p.ev("window.__ctl.hold = 'getGenesisHash'; window.__ctl.held = false; window.__ctl.waiters.splice(0).forEach(r => r()); true");
      }
      const label = "review: " + scenario.mode + " " + scenario.action + " during final devnet check";
      ok(label + ": check reached", await waitFor(p, "window.__ctl.held && window.__ctl.hold === 'getGenesisHash'"));
      if (scenario.action === "stop") await click(p, "btn-stop");
      if (scenario.action === "disconnect") await click(p, "btn-wallet-disconnect");
      if (scenario.action === "account") await p.ev("window.__walletObj['Mock Phantom'].__emit({accounts:[window.__walletObj['Mock Phantom'].__account(2)]})");
      if (scenario.action === "connect") await clickConnect(p, "Mock Phantom");
      if (scenario.action === "payout") await click(p, "btn-payout-change");
      await sleep(100);
      await releaseHeld(p);
      const logged = await hasLog(p, "/Win not sent/");
      await sleep(200);
      ok(label + ": sends nothing and logs why", logged && (await sends(p)) === 0);
      ok(label + ": leaves mining stopped", await p.ev("document.getElementById('btn-stop').disabled"));
      await p.close();
    }

    {
      // The wallet receives a separate copy of the unsigned transaction.
      const p = await reviewPage("wallet");
      await p.ev(`(() => {
        const c = window.__ctl;
        const original = c.sign;
        c.sign = async (...inputs) => {
          const tx = inputs[0].transaction;
          window.__copySameContent = tx instanceof Uint8Array && c.built[0].bytes.length === tx.length && c.built[0].bytes.every((b, i) => b === tx[i]);
          const i = tx.length - 1;
          const mutate = () => { tx[i] ^= 1; };
          // Sign the changed copy, and leave the copy changed.
          mutate();
          inputs[0] = Object.assign({}, inputs[0], { transaction: tx });
          const out = await original(...inputs);
          return out;
        };
        return true;
      })()`);
      await start(p);
      ok("review: copy test opened approval", await waitFor(p, "window.__wallet.signRequests.length === 1"));
      ok("review: wallet gets an equal copy in a different buffer",
        await p.ev("window.__copySameContent && window.__ctl.inputs[0] !== window.__ctl.built[0].result.bytes && window.__ctl.inputs[0].buffer !== window.__ctl.built[0].result.bytes.buffer"));
      await releaseApproval(p);
      ok("review: mutating the wallet's copy cannot change the checked transaction", await hasLog(p, "/wallet changed the transaction/"));
      ok("review: verification used the untouched original",
        await p.ev("(() => { const c = window.__ctl; return c.checks.length > 0 && c.checks[0].original === c.built[0].result.bytes && c.checks[0].bytes.length === c.built[0].bytes.length && c.checks[0].bytes.every((b,i) => b === c.built[0].bytes[i]); })()"));
      await click(p, "btn-stop");
      ok("review: transaction changed through the copy is not sent", (await sends(p)) === 0);
      await p.close();
    }

    for (const kind of ["chains", "features"]) {
      const p = await reviewPage("wallet", { storage: { "sumo.mine.payout": GOOD_PAYOUT } });
      await start(p);
      await waitFor(p, "window.__wallet.signRequests.length === 1");
      await p.ev("(() => { const w = window.__walletObj['Mock Phantom']; w.__emit({chains:w.chains}); w.__emit({features:w.features}); return true; })()");
      ok("review: harmless " + kind + " and features changes keep the wallet connected", await p.ev("!document.getElementById('wallet-connected').hidden && !document.getElementById('btn-stop').disabled"));
      if (kind === "chains") {
        await p.ev("(() => { const w = window.__walletObj['Mock Phantom']; w.chains = ['solana:mainnet']; w.__emit({chains:w.chains}); return true; })()");
      } else {
        await p.ev("(() => { const w = window.__walletObj['Mock Phantom']; const f = Object.assign({}, w.features); delete f['solana:signTransaction']; w.features = f; w.__emit({features:f}); return true; })()");
      }
      const reason = kind === "chains" ? "/no longer supports Solana devnet/" : "/no longer supports signing Solana transactions/";
      ok("review: " + kind + "-only change disconnects the wallet", await p.ev("document.getElementById('wallet-connected').hidden && document.getElementById('btn-connect-header').textContent === 'Connect'"));
      ok("review: " + kind + "-only change stops mining", await p.ev("document.getElementById('btn-stop').disabled"));
      ok("review: " + kind + "-only change explains why", await hasLog(p, reason) && await p.ev(reason + ".test(document.getElementById('wallet-error').textContent)"));
      await releaseApproval(p);
      ok("review: " + kind + "-only change discards pending approval", await waitFor(p, "!document.getElementById('start-reason').textContent.includes('previous win')"));
      await sleep(300);
      ok("review: " + kind + "-only change sends nothing", (await sends(p)) === 0);
      await p.close();
    }

    for (const kind of ["height", "invalid blockhash", "challenge", "target", "mainnet", "lookup error"]) {
      const p = await reviewPage("wallet");
      await start(p);
      ok("review: " + kind + ": approval opened", await waitFor(p, "window.__wallet.signRequests.length === 1"));
      await p.ev("window.__rpcCalls.length = 0; true");
      let method = "", value = null;
      if (kind === "height") { method = "getBlockHeight"; value = 2; }
      if (kind === "invalid blockhash") { method = "isBlockhashValid"; value = { context: { slot: 1 }, value: false }; }
      if (kind === "challenge") { method = "getAccountInfo"; value = changedConfig(79); }
      if (kind === "target") {
        method = "getAccountInfo";
        const b = Buffer.from(configB64(78), "base64");
        b.writeBigUInt64LE(0n, 8 + 32 + 32 + 2 + 32);
        value = { value: { data: [b.toString("base64"), "base64"], owner: "x", lamports: 1, executable: false } };
      }
      if (kind === "mainnet") { method = "getGenesisHash"; value = MAINNET; }
      if (kind === "lookup error") { method = "getBlockHeight"; value = null; }
      await p.ev("window.__ctl.responses[" + JSON.stringify(method) + "] = " + JSON.stringify(value) + "; true");
      await releaseApproval(p);
      if (kind === "mainnet") {
        ok("review: mainnet after approval blocks sending", await hasLog(p, "/Submitting a win blocked/"));
        await sleep(200);
        ok("review: mainnet after approval sends nothing and stops", (await sends(p)) === 0 && await p.ev("document.getElementById('btn-stop').disabled"));
      } else {
        const pattern = (kind === "height" || kind === "invalid blockhash") ? "/transaction expired while waiting for approval/"
          : kind === "lookup error" ? "/Could not read the current devnet block height/" : "/is stale: the block or difficulty changed/";
        ok("review: " + kind + " after approval is logged", await hasLog(p, pattern));
        ok("review: " + kind + " after approval sends nothing", (await sends(p)) === 0);
        ok("review: " + kind + " after approval resumes mining",
          await p.ev("!document.getElementById('btn-stop').disabled && (window.__ctl.workers.length > 1 || window.__ctl.workers[0].__sent.includes('resume'))"));
        const rc = await calls(p);
        if (kind !== "lookup error") {
          ok("review: " + kind + " rechecked chain, block height and devnet after approval",
            ["getAccountInfo", "getBlockHeight", "getGenesisHash"].every((m) => rc.some((c) => c.method === m)));
        }
      }
      await stopAndClose(p);
    }
    {
      // Later approval within the validity window still sends exactly once.
      const p = await reviewPage("wallet");
      await start(p);
      await waitFor(p, "window.__wallet.signRequests.length === 1");
      await p.ev("window.__rpcCalls.length = 0; true");
      await hold(p, "getSignatureStatuses");
      await releaseApproval(p);
      ok("review: valid blockhash after approval is sent", await waitFor(p, "window.__ctl.held"));
      const rc = await calls(p);
      const sendAt = rc.findIndex((c) => c.method === "sendTransaction");
      const before = rc.slice(0, sendAt).map((c) => c.method);
      ok("review: valid approval checks freshness, then devnet, immediately before sending",
        before.includes("getAccountInfo") && before.includes("getBlockHeight") && before.includes("isBlockhashValid")
        && before[before.length - 1] === "getGenesisHash");
      ok("review: valid approval sends one transaction", (await sends(p)) === 1);
      await click(p, "btn-stop");
      await releaseHeld(p);
      await p.close();
    }

    // ---------------- cancelling unsent wins and RPC time limits ----------------
    const enabledStart = "!document.getElementById('btn-start').disabled";
    const approvalHint = "(() => { const h = document.getElementById('approval-notice'); return !!h && !h.hidden && getComputedStyle(h).display !== 'none' && /Press Stop mining to cancel/i.test(h.textContent); })()";
    const waitingApproval = "!document.getElementById('btn-stop').disabled && document.getElementById('status-badge').textContent.includes('Waiting for wallet approval')";

    {
      const p = await reviewPage("wallet");
      await start(p);
      ok("cancel: wallet approval opened", await waitFor(p, "window.__wallet.signRequests.length === 1"));
      ok("cancel: pending approval shows that Stop cancels it", await p.ev(approvalHint));
      await click(p, "btn-stop");
      ok("cancel: Stop after a never-answered wallet request enables Start", await waitFor(p, enabledStart, 1500));
      ok("cancel: Stop hides the approval hint", await p.ev("(() => { const h = document.getElementById('approval-notice'); return !!h && h.hidden; })()"));
      await start(p);
      ok("cancel: new run after an abandoned request opens a new approval", await waitFor(p, "window.__wallet.signRequests.length === 2", 10000));
      await p.ev("document.getElementById('btn-start').click(); for (const w of window.__ctl.workers) if (w.onmessage) w.onmessage({data:{type:'found',guess:'1'}}); true");
      await releaseApproval(p); // late signed reply from the abandoned run
      await sleep(600);
      ok("cancel: late approval after Stop sends nothing", (await sends(p)) === 0);
      ok("cancel: new run opens exactly one approval despite duplicate wins and a late reply", (await approvals(p)) === 2);
      ok("cancel: late approval leaves the new approval pending", await p.ev(waitingApproval));
      await hold(p, "getSignatureStatuses");
      await releaseApproval(p);
      ok("cancel: the new run can send its own approved transaction", await waitFor(p, "window.__ctl.held"));
      ok("cancel: only the new run sends one transaction", (await sends(p)) === 1);
      await releaseHeld(p);
      await stopAndClose(p);
    }
    {
      // Late rejection from an abandoned request is ignored too.
      const p = await reviewPage("wallet");
      await p.ev("(() => { const c = window.__ctl; const original = c.sign; let n = 0; c.sign = (...inputs) => { if (++n > 1) return original(...inputs); window.__wallet.signRequests.push({}); return new Promise((resolve, reject) => { window.__lateReject = () => { const e = new Error('User rejected the request.'); e.code = 4001; reject(e); }; }); }; return true; })()");
      await start(p);
      ok("cancel: rejectable approval opened", await waitFor(p, "!!window.__lateReject"));
      await click(p, "btn-stop");
      await start(p);
      ok("cancel: new run starts while abandoned wallet request remains", await waitFor(p, "window.__wallet.signRequests.length === 2", 5000));
      await p.ev("window.__lateReject(); true");
      await sleep(400);
      ok("cancel: late rejection does not resume workers or send",
        (await sends(p)) === 0 && (await approvals(p)) === 2 && await p.ev("!window.__ctl.workers[window.__ctl.workers.length - 1].__sent.includes('resume') && !window.__logHistory.some(t => /You rejected the approval/.test(t))"));
      await stopAndClose(p);
    }
    for (const kind of ["button", "wallet event", "wallet never disconnects"]) {
      const p = await reviewPage("wallet", { storage: { "sumo.mine.payout": GOOD_PAYOUT } });
      await start(p);
      ok("cancel disconnect (" + kind + "): approval opened", await waitFor(p, "window.__wallet.signRequests.length === 1"));
      if (kind === "wallet event") {
        await p.ev("window.__walletObj['Mock Phantom'].__emit({accounts:[]}); true");
      } else {
        if (kind === "wallet never disconnects") {
          await p.ev("window.__walletObj['Mock Phantom'].features['standard:disconnect'].disconnect = () => new Promise(() => {}); true");
        }
        await click(p, "btn-wallet-disconnect");
      }
      ok("cancel disconnect (" + kind + "): stops mining and enables Start",
        await waitFor(p, "!document.getElementById('btn-start').disabled && document.getElementById('btn-stop').disabled && document.getElementById('wallet-connected').hidden", 1500));
      await clickConnect(p, "Mock Phantom");
      await start(p);
      ok("cancel disconnect (" + kind + "): new run opens one approval", await waitFor(p, "window.__wallet.signRequests.length === 2", 10000));
      await releaseApproval(p);
      await sleep(500);
      ok("cancel disconnect (" + kind + "): late approval sends nothing and leaves new run active",
        (await sends(p)) === 0 && (await approvals(p)) === 2 && await p.ev(waitingApproval));
      await stopAndClose(p);
    }

    // Shorten only the page's 15-second RPC timers during a submission, and record fetch signals.
    async function installTimeoutControls(p) {
      await p.ev("(" + function () {
        const originalTimeout = window.setTimeout;
        const originalClear = window.clearTimeout;
        window.__fastRpc = false;
        window.__signals = [];
        const timers = new Map();
        let latest = null;
        window.setTimeout = function (fn, ms, ...args) {
          if (ms !== 15000) return originalTimeout.call(window, fn, ms, ...args);
          const t = { fn };
          t.id = originalTimeout.call(window, fn, window.__fastRpc ? 300 : ms);
          timers.set(t.id, t);
          latest = t;
          return t.id;
        };
        window.clearTimeout = function (id) {
          const t = timers.get(id);
          if (t) { originalClear.call(window, t.id); timers.delete(id); }
          else originalClear.call(window, id);
        };
        window.__expireSoon = () => {
          if (!latest || !timers.has(latest.id)) return;
          originalClear.call(window, latest.id);
          latest.id = originalTimeout.call(window, latest.fn, 300);
        };
        const f = window.fetch;
        window.fetch = (url, opts) => {
          const b = JSON.parse(opts.body);
          if (b.method === "sendTransaction") window.__sendAttempts = (window.__sendAttempts || 0) + 1;
          if (window.__ctl.hold === b.method) {
            window.__signals.push(opts.signal || null);
            if (window.__accelerate !== false) window.__expireSoon();
          }
          return f(url, opts);
        };
        return true;
      }.toString() + ")()");
    }

    const timeoutCases = [
      { mode: "wallet", method: "getLatestBlockhash", phase: "before" },
      { mode: "wallet", method: "simulateTransaction", phase: "before" },
      { mode: "wallet", method: "getBlockHeight", phase: "after" },
      { mode: "wallet", method: "isBlockhashValid", phase: "after" },
      { mode: "wallet", method: "getAccountInfo", phase: "after" },
      { mode: "wallet", method: "getGenesisHash", phase: "after" },
      { mode: "temp", method: "getLatestBlockhash", phase: "before" },
      { mode: "temp", method: "simulateTransaction", phase: "before" },
      { mode: "wallet", method: "sendTransaction", phase: "after", sent: 1 },
      { mode: "temp", method: "sendTransaction", phase: "before", sent: 1 },
      { mode: "wallet", method: "getSignatureStatuses", phase: "after", sent: 1 },
    ];
    for (const tc of timeoutCases) {
      const p = await reviewPage(tc.mode);
      const label = "timeout: " + tc.mode + " " + tc.method;
      await installTimeoutControls(p);
      if (tc.phase === "after") {
        await start(p);
        await waitFor(p, "window.__wallet.signRequests.length === 1");
        await p.ev("window.__fastRpc = true; true");
        await hold(p, tc.method);
        await releaseApproval(p);
      } else {
        await hold(p, tc.method);
        await start(p);
      }
      ok(label + ": request reached", await waitFor(p, "window.__ctl.held"));
      ok(label + ": logs a plain timeout", await waitFor(p, "window.__logHistory.some(t => /Devnet took too long to respond/.test(t))", 3000));
      ok(label + ": releases the lock and enables Start", await waitFor(p, enabledStart + " && document.getElementById('btn-stop').disabled", 3000));
      ok(label + ": aborts the hung request", await p.ev("window.__signals.length === 1 && !!window.__signals[0] && window.__signals[0].aborted"));
      const expected = tc.sent || 0;
      ok(label + ": sends no extra transaction", (await p.ev("window.__sendAttempts || 0")) === expected);
      if (expected) ok(label + ": warns that the transaction may have been sent", await hasLog(p, "/may have been sent/"));
      else ok(label + ": says nothing was sent", await hasLog(p, "/Nothing was sent/"));
      await releaseHeld(p);
      await p.ev("window.__fastRpc = false; true");
      await sleep(200);
      ok(label + ": late RPC reply changes nothing", (await sends(p)) === expected && await p.ev(enabledStart));
      await start(p);
      ok(label + ": Start can begin a new run", await waitFor(p, "window.__ctl.workers.length >= 2", 5000));
      await stopAndClose(p);
    }

    {
      // The time limit also covers a response whose body never finishes arriving.
      const p = await reviewPage("wallet");
      await installTimeoutControls(p);
      await start(p);
      await waitFor(p, "window.__wallet.signRequests.length === 1");
      await p.ev("(() => { const f = window.fetch; window.fetch = async (url, opts) => { const b = JSON.parse(opts.body); if (b.method === 'getBlockHeight') { window.__signals.push(opts.signal || null); window.__expireSoon(); return { ok: true, status: 200, json: () => new Promise(() => {}) }; } return f(url, opts); }; window.__fastRpc = true; return true; })()");
      await releaseApproval(p);
      ok("timeout: unfinished RPC response releases the lock", await waitFor(p, enabledStart + " && document.getElementById('btn-stop').disabled", 3000));
      ok("timeout: unfinished RPC response sends nothing and aborts", (await sends(p)) === 0 && await p.ev("window.__signals.length === 1 && window.__signals[0].aborted"));
      await stopAndClose(p);
    }

    // ---------------- wallet chooser review: duplicate names, rejected transactions, focus ----------------
    {
      const reg = (p, name, seed) => p.ev('(() => {' +
        'const base = SumoWalletUI.detectedWallets()[0];' +
        'const seed = ' + (seed || 1) + ';' +
        'const w = { name: ' + JSON.stringify(name) + ", icon: 'data:image/png;base64,TEFURQ==', chains: ['solana:devnet'], accounts: []," +
        "features: { 'standard:connect': { connect: async () => { window.__lateConnects = (window.__lateConnects || 0) + 1;" +
        "const a = base.__account(seed); w.accounts = [a]; return { accounts: [a] }; } }," +
        "'solana:signTransaction': { signTransaction: async () => [] } } };" +
        "window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: api => api.register(w) })); return true; })()");
      const detectedRows = async (p) => (await chooserRows(p)).filter(r => /Detected/.test(r.text));
      const disconnected = (p) => p.ev("document.getElementById('wallet-connected').hidden");
      const choose = (p, i) => p.ev("document.querySelectorAll('#wallet-chooser-list .wc-row')[" + i + "].querySelector('.wc-row-main').click()");

      {
        const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Phantom" },
          walletMock: { pubkeys: PUBKEYS, wallets: [
            phantom({ name: "Phantom", seed: 2, icon: "data:image/png;base64,RkFLRQ==" }),
            phantom({ name: "Phantom", seed: 1 }),
            phantom({ name: "Other", seed: 1 })
          ] } });
        await sleep(200);
        ok("duplicates: neither same-named wallet reconnects silently",
          await p.ev("window.__wallet.connectCalls === 0") && await disconnected(p));
        await openChooser(p);
        const rows = await detectedRows(p);
        ok("duplicates: both same-named wallets are listed separately with text labels",
          rows.length === 3 && rows[0].name === "Phantom" && rows[1].name === "Phantom"
          && /Same name: 1 of 2/.test(rows[0].text) && /Same name: 2 of 2/.test(rows[1].text)
          && !/Same name/.test(rows[2].text));
        ok("duplicates: no same-named wallet gets the Last used tag", rows.every(r => !/Last used/.test(r.text)));
        await choose(p, 1);
        await waitFor(p, "!document.getElementById('wallet-connected').hidden");
        ok("duplicates: choosing the second same-named wallet connects that wallet",
          (await p.ev("document.getElementById('wallet-addr').textContent")) === ADDR1);
        await reg(p, "Phantom", 2);
        await sleep(200);
        ok("duplicates: a later duplicate keeps a manually chosen wallet connected",
          !(await disconnected(p)) && (await p.ev("document.getElementById('wallet-addr').textContent")) === ADDR1);
        await p.close();
      }

      {
        const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Phantom" },
          walletMock: { pubkeys: PUBKEYS, wallets: [
            phantom({ name: "Phantom", chains: ["solana:mainnet"] }),
            phantom({ name: "phantom", seed: 2 })
          ] } });
        await openChooser(p);
        const rows = await detectedRows(p);
        ok("duplicates: an unavailable Phantom is still listed beside a usable one with different letter case",
          rows.length === 2 && rows[0].disabled && !rows[1].disabled
          && rows.every(r => /Same name/.test(r.text) && !/Last used/.test(r.text)));
        ok("duplicates: names differing only by case block silent reconnect",
          await p.ev("window.__wallet.connectCalls === 0") && await disconnected(p));
        await p.close();
      }

      {
        const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Phantom", "sumo.wallet.noAutoReconnect": "1" },
          walletMock: { pubkeys: PUBKEYS, wallets: [phantom({ name: "Phantom" })] } });
        await openChooser(p);
        const before = await detectedRows(p);
        ok("duplicates: a unique Phantom still shows Last used", before.length === 1 && /Last used/.test(before[0].text));
        await p.ev("(() => { const w = SumoWalletUI.detectedWallets()[0]; window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: api => api.register(w) })); return true; })()");
        ok("duplicates: registering the identical wallet object again adds no row", (await detectedRows(p)).length === 1);
        await reg(p, "Phantom", 2);
        const after = await detectedRows(p);
        ok("duplicates: registering a duplicate while the chooser is open updates labels and removes Last used",
          after.length === 2 && after.every(r => /Same name: [12] of 2/.test(r.text) && !/Last used/.test(r.text)));
        await p.close();
      }

      {
        const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Phantom" },
          walletMock: { pubkeys: PUBKEYS, mode: "late", wallets: [
            phantom({ name: "Phantom", seed: 2 }), phantom({ name: "Phantom", seed: 1 })
          ] } });
        await waitFor(p, "SumoWalletUI.detectedWallets().length === 2");
        await sleep(200);
        ok("duplicates: late wallets registered together do not reconnect silently",
          await p.ev("window.__wallet.connectCalls === 0") && await disconnected(p));
        await p.close();
      }

      {
        const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Phantom" },
          walletMock: { pubkeys: PUBKEYS, wallets: [phantom({ name: "Phantom", connect: "hold" })] } });
        await waitFor(p, "(window.__wallet.releaseConnect || []).length === 1");
        await reg(p, "Phantom", 2);
        await p.ev("window.__wallet.releaseConnect.splice(0).forEach(r => r()); true");
        await sleep(400);
        ok("duplicates: a duplicate arriving during silent reconnect prevents that connection",
          await disconnected(p) && await p.ev("!window.__lateConnects"));
        await openChooser(p);
        const rows = await detectedRows(p);
        ok("duplicates: after the cancelled silent reconnect both wallets can be chosen",
          rows.length === 2 && rows.every(r => !r.disabled && !/Last used/.test(r.text)));
        await choose(p, 1);
        await waitFor(p, "!document.getElementById('wallet-connected').hidden");
        ok("duplicates: manual choice after a cancelled silent reconnect works",
          await p.ev("document.getElementById('wallet-addr').textContent") === ADDR2);
        await p.close();
      }

      {
        const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Phantom" },
          walletMock: { pubkeys: PUBKEYS, wallets: [phantom({ name: "Phantom" })] } });
        const connected = await waitFor(p, "!document.getElementById('wallet-connected').hidden");
        await reg(p, "Solflare", 2);
        ok("duplicates: a later wallet with a different name keeps the silent connection",
          connected && !(await disconnected(p)));
        await reg(p, "Phantom", 2);
        await sleep(200);
        ok("duplicates: a later duplicate disconnects an automatically reconnected wallet and asks the user to choose",
          await disconnected(p) && await p.ev("document.getElementById('btn-connect-header').textContent === 'Connect' && /More than one wallet named Phantom/.test(document.getElementById('wallet-error').textContent)"));
        await reg(p, "Another", 1);
        await sleep(200);
        ok("duplicates: no silent reconnect happens after that",
          await p.ev("window.__wallet.connectCalls === 1 && !window.__lateConnects") && await disconnected(p));
        await p.close();
      }

      {
        const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Backpack" },
          walletMock: { pubkeys: PUBKEYS, wallets: [
            phantom({ name: "Backpack", noSign: true, seed: 2 }),
            phantom({ name: "Backpack", seed: 1 })
          ] } });
        ok("Backpack: unusable placeholder is replaced and the full wallet reconnects silently",
          await waitFor(p, "!document.getElementById('wallet-connected').hidden")
          && (await p.ev("document.getElementById('wallet-addr').textContent")) === ADDR1);
        await click(p, "btn-wallet-disconnect");
        await sleep(200);
        await openChooser(p);
        const rows = await detectedRows(p);
        ok("Backpack: placeholder and full wallet show as one Last used entry",
          rows.length === 1 && !rows[0].disabled && /Last used/.test(rows[0].text) && !/Same name/.test(rows[0].text));
        await reg(p, "Backpack", 2);
        const more = await detectedRows(p);
        ok("Backpack: an additional Backpack wallet reveals all entries as duplicates",
          more.length === 3 && more.every(r => /Same name: [123] of 3/.test(r.text) && !/Last used/.test(r.text)));
        await p.close();
      }

      {
        const p = await openPage({ storage: { "sumo.wallet.lastUsed": "Backpack" },
          walletMock: { pubkeys: PUBKEYS, duplicate: true, wallets: [phantom({ name: "Backpack" })] } });
        await sleep(300);
        await openChooser(p);
        const usable = await detectedRows(p);
        ok("Backpack: two usable Backpack wallets stay separate even when the second claims the Backpack global",
          usable.length === 2 && usable.every(r => /Same name: [12] of 2/.test(r.text) && !/Last used/.test(r.text) && !r.disabled));
        ok("Backpack: ambiguous usable Backpack wallets do not reconnect silently",
          await p.ev("window.__wallet.connectCalls === 0 && document.getElementById('wallet-connected').hidden"));
        await p.close();

        const late = await openPage({ storage: { "sumo.wallet.lastUsed": "Backpack" },
          walletMock: { pubkeys: PUBKEYS, wallets: [phantom({ name: "Backpack", seed: 1 })] } });
        ok("Backpack: first usable wallet reconnects silently", await waitFor(late, "!document.getElementById('wallet-connected').hidden"));
        await late.ev('(() => {' +
          "const base = window.__walletObj.Backpack;" +
          "const w = { name: 'Backpack', chains: ['solana:devnet'], accounts: [], features: {" +
          "'standard:connect': { connect: async () => ({ accounts: [base.__account(2)] }) }," +
          "'solana:signTransaction': { signTransaction: async () => [] } } };" +
          "window.__backpackWalletStandardImpl = w;" +
          "window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: api => api.register(w) })); return true; })()");
        ok("Backpack: a later usable Backpack claiming the global disconnects the automatic connection",
          await waitFor(late, "document.getElementById('wallet-connected').hidden", 3000));
        await openChooser(late);
        const lateRows = await detectedRows(late);
        ok("Backpack: both remain visible after the later registration",
          lateRows.length === 2 && lateRows.every(r => /Same name/.test(r.text)));
        await late.close();
        const q = await openPage({ storage: { "sumo.wallet.lastUsed": "Backpack" },
          walletMock: { pubkeys: PUBKEYS, wallets: [
            phantom({ name: "Backpack", seed: 2 }), phantom({ name: "Backpack", seed: 1 })
          ] } });
        await openChooser(q);
        const rows = await detectedRows(q);
        ok("Backpack: unrelated duplicate Backpack wallets are not merged",
          rows.length === 2 && rows.every(r => /Same name/.test(r.text) && !/Last used/.test(r.text))
          && await q.ev("window.__wallet.connectCalls === 0"));
        await q.close();
      }

      for (const kind of ["changed", "appended instruction", "unsigned"]) {
        const p = await openPage(miningCfg({ pubkeys: PUBKEYS,
          sign: kind === "changed" ? "tamper" : kind === "unsigned" ? "unsigned" : "ok",
          wallets: [phantom()] }));
        await clickConnect(p, "Mock Phantom");
        if (kind === "appended instruction") {
          await p.ev("(" + function () {
            const f = window.__walletObj["Mock Phantom"].features["solana:signTransaction"];
            const original = f.signTransaction;
            window.__appendAttempts = 0;
            f.signTransaction = async function (input) {
              window.__appendAttempts++;
              const msg = Uint8Array.from(input.transaction).slice(65);
              let o = 3; const n = msg[o++]; o += 32 * n + 32;
              const added = new Uint8Array([msg[o + 1], 0, 1, 7]);
              const changed = new Uint8Array(msg.length + added.length);
              changed.set(msg); changed[o] += 1; changed.set(added, msg.length);
              const der = new Uint8Array(48);
              der.set([0x30, 0x2e, 2, 1, 0, 0x30, 5, 6, 3, 0x2b, 0x65, 0x70, 4, 0x22, 4, 0x20]);
              der.fill(1, 16);
              const key = await crypto.subtle.importKey("pkcs8", der, { name: "Ed25519" }, false, ["sign"]);
              const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, changed));
              const res = new Uint8Array(65 + changed.length);
              res[0] = 1; res.set(sig, 1); res.set(changed, 65);
              return [{ signedTransaction: res }];
            };
            window.__restoreSign = () => { f.signTransaction = original; };
            return true;
          }.toString() + ")()");
        }
        await start(p);
        const shown = await waitFor(p, "/^\\[STOPPED\\] The wallet /.test(document.getElementById('wallet-error').textContent)");
        const visible = await p.ev("(() => { const e = document.getElementById('wallet-error'); return {" +
          "visible: !!e.closest('#step-wallet') && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().height > 0," +
          "text: e.textContent }; })()");
        ok("rejected signature (" + kind + "): mining card shows a visible message that nothing was sent",
          shown && visible.visible && /Nothing was sent/.test(visible.text)
          && (kind === "unsigned" ? /invalid transaction or signature/.test(visible.text) : /wallet changed the transaction/.test(visible.text)));
        const ready = await waitFor(p, "!document.getElementById('btn-start').disabled && document.getElementById('btn-stop').disabled");
        await sleep(1500);
        ok("rejected signature (" + kind + "): mining stops and Start is available again",
          ready && await p.ev("document.getElementById('btn-stop').disabled && !document.getElementById('btn-start').disabled"));
        const count = await p.ev(kind === "appended instruction" ? "window.__appendAttempts" : "window.__wallet.signRequests.length");
        ok("rejected signature (" + kind + "): no further approvals, no resumed mining and nothing sent",
          count === 1 && (await sends(p)) === 0 && !/Carrying on mining/.test(await logs(p))
          && await p.ev("document.getElementById('status-badge').textContent === 'Stopped'"));
        if (kind === "appended instruction") {
          await p.ev("window.__restoreSign(); true");
          await start(p);
          ok("rejected signature: manual Start clears the message",
            await waitFor(p, "document.getElementById('wallet-error').textContent === ''"));
          ok("rejected signature: manual Start can send a later unchanged transaction",
            await waitFor(p, "window.__rpcCalls.some(c => c.method === 'sendTransaction')"));
        }
        await stopAndClose(p);
      }

      {
        const p = await reviewPage("wallet");
        await p.ev("(() => { window.SumoSolana.checkWalletSignedTx = async () => { await new Promise(r => { window.__releaseCheck = r; }); return { ok: false, error: 'The wallet changed the transaction before signing it. Nothing was sent.' }; }; return true; })()");
        await start(p);
        await waitFor(p, "window.__wallet.signRequests.length === 1");
        await releaseApproval(p);
        await waitFor(p, "typeof window.__releaseCheck === 'function'");
        await click(p, "btn-stop");
        await waitFor(p, "!document.getElementById('btn-start').disabled");
        await start(p);
        const restarted = await waitFor(p, "window.__wallet.signRequests.length === 2");
        await p.ev("window.__releaseCheck(); true");
        await sleep(300);
        ok("rejected signature: a late rejected result from a stopped run does not stop the new run",
          restarted && await p.ev("!document.getElementById('btn-stop').disabled && document.getElementById('wallet-error').textContent === ''")
          && (await sends(p)) === 0);
        await stopAndClose(p);
      }

      {
        const p = await openPage({ walletMock: { pubkeys: PUBKEYS, wallets: [
          phantom({ name: "Phantom", connect: "reject" }),
          phantom({ name: "Phantom", seed: 2, connect: "hold" }),
          phantom({ name: "Other", connect: "error" })
        ] } });
        await openChooser(p);
        const focusRow = (i) => p.ev("document.querySelectorAll('#wallet-chooser-list .wc-row')[" + i + "].querySelector('.wc-row-main').focus()");
        const focused = () => p.ev("(() => { const a = document.activeElement; const li = a && a.closest && a.closest('#wallet-chooser-list .wc-row');" +
          "if (li) return { row: [...document.querySelectorAll('#wallet-chooser-list .wc-row')].indexOf(li), name: li.getAttribute('data-wallet-name') };" +
          "return { id: a && a.id }; })()");

        await focusRow(1);
        await reg(p, "Late", 1);
        let f = await focused();
        ok("focus: redraw keeps focus on the same duplicate wallet row", f.row === 1 && f.name === "Phantom");

        const solflare = await p.ev("[...document.querySelectorAll('#wallet-chooser-list .wc-row')].findIndex(r => r.getAttribute('data-wallet-name') === 'Solflare')");
        await focusRow(solflare);
        await reg(p, "Another late", 1);
        f = await focused();
        ok("focus: redraw keeps focus on the same install link", f.name === "Solflare");

        await reg(p, "Solflare", 1);
        f = await focused();
        ok("focus: a removed install row moves focus to Close", f.id === "btn-wallet-chooser-close");

        await focusRow(2);
        f = await p.ev("(() => { document.activeElement.click(); return document.activeElement.id; })()");
        ok("focus: a connecting disabled row moves focus to Close", f === "btn-wallet-chooser-close");
        await waitFor(p, "/ERROR/.test(document.getElementById('wallet-chooser-status').textContent)");
        await sleep(100);
        f = await focused();
        ok("focus: after a connection error focus returns to the selected row", f.row === 2 && f.name === "Other");

        await focusRow(0);
        await p.ev("document.activeElement.click()");
        await waitFor(p, "/CANCELLED/.test(document.getElementById('wallet-chooser-status').textContent)");
        await sleep(100);
        f = await focused();
        ok("focus: cancelling a connection restores focus to the same row", f.row === 0 && f.name === "Phantom");

        await focusRow(3);
        await p.ev("(() => { const w = SumoWalletUI.detectedWallets().find(w => w.name === 'Late'); w.chains = ['solana:mainnet']; return true; })()");
        await reg(p, "Yet another", 1);
        f = await focused();
        ok("focus: a row that becomes unavailable moves focus to Close", f.id === "btn-wallet-chooser-close");

        await reg(p, "Final late", 1);
        ok("focus: redraw leaves focus on Close when Close had it", (await focused()).id === "btn-wallet-chooser-close");

        await click(p, "btn-wallet-chooser-close");
        await reg(p, "After closing", 1);
        ok("focus: registering a wallet after closing does not take focus away",
          await p.ev("document.getElementById('wallet-chooser-backdrop').hidden && document.activeElement.id === 'btn-connect-main'"));
        await p.close();
      }

      {
        const p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }));
        await openChooser(p, "btn-connect-header");
        await p.ev("(() => { const b = document.querySelector('#wallet-chooser-list .wc-row-main'); b.focus(); b.click(); })()");
        await waitFor(p, "document.getElementById('wallet-chooser-backdrop').hidden");
        ok("focus: successful connection still returns focus to the header button",
          (await p.ev("document.activeElement && document.activeElement.id")) === "btn-connect-header");
        await p.close();
      }
    }


    // ---------------- Stage 2: /mine/ redirect, trimmed balances, cross-page Connect ----------------
    {
      const p = await openPage({ path: "/mine/" });
      ok("stage2: /mine/ redirects to front page", await waitFor(p, "location.pathname === '/' && !!document.getElementById('mine-title')", 5000));
      await p.close();
    }
    {
      const wcfg = { pubkeys: PUBKEYS, wallets: [phantom()] };
      const p1 = await openPage({ walletMock: wcfg, feeLamports: 1480000000 });
      await openChooser(p1);
      await p1.ev("document.querySelector('#wallet-chooser-list button.wc-row-main').click()");
      ok("stage2: connected on front page", await waitFor(p1, "!document.getElementById('wallet-connected').hidden", 5000));
      const addr = await p1.ev("document.getElementById('wallet-addr').textContent");
      const last = await p1.ev("localStorage.getItem('sumo.wallet.lastUsed')");
      ok("stage2: wallet summary trims trailing zeros (1.48 SOL)", /1\.48 SOL/.test(await p1.ev("document.getElementById('wallet-summary').textContent")));
      await p1.close();

      const openDoc = async (docPath, storage) => {
        const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
        const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
        const s = (m, params) => cdp.send(m, params, sessionId);
        await s("Page.enable");
        await s("Runtime.enable");
        await s("Page.addScriptToEvaluateOnNewDocument", { source: mockScript({ storage: storage || {} }) + "\n" + walletMockScript(wcfg) });
        await s("Page.navigate", { url: "http://127.0.0.1:" + port + docPath });
        await sleep(600);
        const ev = async (expr) => {
          const r = await s("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
          if (r.exceptionDetails) throw new Error("eval failed: " + r.exceptionDetails.text);
          return r.result.value;
        };
        return { ev, close: () => cdp.send("Target.closeTarget", { targetId }) };
      };
      const shortA = addr.slice(0, 4) + "\u2026" + addr.slice(-4);
      const pg = await openDoc("/mining-guide.html", { "sumo.wallet.lastUsed": last });
      ok("stage2: Guide silently reconnects wallet", await waitFor(pg, "document.getElementById('btn-connect-header').textContent === " + JSON.stringify(shortA), 5000));
      await pg.ev("document.getElementById('btn-connect-header').click(); document.getElementById('btn-wallet-menu-disconnect').click()");
      ok("stage2: Disconnect on Guide resets header and sets noAutoReconnect",
        await waitFor(pg, "document.getElementById('btn-connect-header').textContent === 'Connect' && localStorage.getItem('sumo.wallet.noAutoReconnect') === '1'", 3000));
      await pg.close();

      const ps = await openDoc("/stats/", { "sumo.wallet.lastUsed": last, "sumo.wallet.noAutoReconnect": "1" });
      ok("stage2: Stats respects Disconnect from Guide", (await ps.ev("document.getElementById('btn-connect-header').textContent")) === "Connect");
      await ps.close();

      const blocked = ["TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", "11111111111111111111111111111111"];
      for (const docPath of ["/mining-guide.html", "/stats/", "/whitepaper.html"]) {
        const pb = await openDoc(docPath, { "sumo.wallet.noAutoReconnect": "1" });
        for (const kind of ["token2022", "system", "program", "config", "mint", "account change"]) {
          if (kind === "account change") {
            await pb.ev("document.getElementById('btn-connect-header').click(); document.querySelector('#wallet-chooser-list button.wc-row-main').click(); true");
            await waitFor(pb, "document.getElementById('btn-connect-header').textContent === " + JSON.stringify(shortA), 3000);
            const wasConnected = await pb.ev("document.getElementById('btn-connect-header').textContent !== 'Connect'");
            await pb.ev("window.__walletObj['Mock Phantom'].__emit({accounts:[{address:SUMO.program_id,chains:['solana:devnet']}]}); true");
            ok("shared validator: " + docPath + " disconnects on a blocked account change",
              wasConnected && await pb.ev("document.getElementById('btn-connect-header').textContent === 'Connect'"));
            continue;
          }
          await pb.ev("(() => { const w = window.__walletObj['Mock Phantom']; const bad = " +
            JSON.stringify(kind) + "; const address = bad === 'token2022' ? " + JSON.stringify(blocked[0]) +
            " : bad === 'system' ? " + JSON.stringify(blocked[1]) +
            " : bad === 'program' ? SUMO.program_id : bad === 'config' ? SUMO.config : SUMO.mint;" +
            " const c = w.features['standard:connect']; w.__origConnect = w.__origConnect || c.connect;" +
            " c.connect = async () => ({accounts:[{address,chains:['solana:devnet']}]});" +
            " document.getElementById('btn-connect-header').click(); document.querySelector('#wallet-chooser-list button.wc-row-main').click(); return true; })()");
          const rejected = await waitFor(pb, "(() => { const e = document.getElementById('wallet-chooser-status'); return e && !e.hidden && /Sumo Frog program address|Solana system address/.test(e.textContent); })()", 3000);
          ok("shared validator: " + docPath + " rejects " + kind + " address",
            rejected && await pb.ev("document.getElementById('btn-connect-header').textContent === 'Connect'"));
          await pb.ev("(() => { const w = window.__walletObj['Mock Phantom']; w.features['standard:connect'].connect = w.__origConnect; document.getElementById('btn-wallet-chooser-close').click(); return true; })()");
        }
        await pb.close();
      }
      const pw = await openDoc("/whitepaper.html", { "sumo.wallet.lastUsed": last });
      ok("stage2: Whitepaper silently reconnects when not disconnected", await waitFor(pw, "document.getElementById('btn-connect-header').textContent === " + JSON.stringify(shortA), 5000));
      await pw.close();
    }

    // ---------------- 30 Dec review: shared fee wallet across tabs and Settings focus ----------------
    {
      const KEY = "sumo.mine.feeSecret";
      const openTemp = (p) => p.ev("document.getElementById('temp-wallet').open = true; true");
      const addr = (p) => p.ev("document.getElementById('fee-addr').textContent");
      const stored = (p) => p.ev("localStorage.getItem('sumo.mine.feeSecret')");
      const storedAddr = (p) => p.ev("(async () => { const h = localStorage.getItem('sumo.mine.feeSecret'); if (!h) return ''; const k = await SumoSolana.keypairFromSecret(Uint8Array.from(h.match(/.{2}/g).map(x => parseInt(x, 16)))); return SumoSolana.b58encode(k.publicKey); })()");
      const delayGeneration = (p) => p.ev("(() => { const api = SumoSolana; const orig = api.generateKeypair; window.__genWaiting = 0; window.__genRelease = []; api.generateKeypair = async () => { const k = await orig(); window.__genWaiting++; await new Promise(r => window.__genRelease.push(r)); return k; }; window.__releaseGen = () => { api.generateKeypair = orig; window.__genRelease.splice(0).forEach(r => r()); }; return true; })()");

      for (const noLocks of [false, true]) {
        const label = noLocks ? "tabs without Web Locks" : "tabs with Web Locks";
        const a = await openPage({ noLocks, feeLamports: 2000000000 });
        const b = await openPage({ noLocks, keepStorage: true, feeLamports: 2000000000 });
        await delayGeneration(a);
        await delayGeneration(b);
        await openTemp(a);
        ok(label + ": first tab starts generating", await waitFor(a, "window.__genWaiting === 1", 3000));
        await openTemp(b);
        if (noLocks) {
          ok(label + ": second tab also generates before either saves", await waitFor(b, "window.__genWaiting === 1", 3000));
          await a.ev("window.__releaseGen(); true");
          ok(label + ": first tab saves its wallet", await waitFor(a, "!!localStorage.getItem('sumo.mine.feeSecret')", 3000));
          const first = await stored(a);
          await b.ev("window.__releaseGen(); true");
          await waitFor(b, "document.getElementById('fee-addr').textContent !== 'Not created yet'", 3000);
          ok(label + ": second tab does not overwrite the stored wallet", (await stored(b)) === first);
        } else {
          await sleep(250);
          ok(label + ": second tab waits for the lock", (await b.ev("window.__genWaiting")) === 0
            && await a.ev("window.__lockNames.includes('sumo.mine.fee-wallet')")
            && await b.ev("window.__lockNames.includes('sumo.mine.fee-wallet')"));
          await a.ev("window.__releaseGen(); true");
        }
        ok(label + ": both tabs show the stored wallet", await waitFor(b,
          "document.getElementById('fee-addr').textContent.length > 30", 3000)
          && (await addr(a)) === (await storedAddr(a)) && (await addr(b)) === (await addr(a)));
        await a.close(); await b.close();
      }

      {
        const a = await openPage({ feeLamports: 2000000000, storage: { "sumo.mine.payout": GOOD_PAYOUT } });
        const b = await openPage({ keepStorage: true, feeLamports: 2000000000 });
        ok("tabs: a new tab and an existing tab load the saved wallet", (await addr(a)) === (await addr(b)) && (await addr(a)).length > 30);
        const original = await stored(a);

        // Cancelled Forget leaves the wallet alone.
        await a.ev("window.__realConfirm = window.confirm; window.confirm = () => false; document.getElementById('btn-forget').click(); true");
        await sleep(250);
        ok("tabs: cancelling Forget keeps the wallet in both tabs",
          (await stored(a)) === original && (await addr(b)) === (await storedAddr(a)));

        await a.ev("window.confirm = window.__realConfirm; window.__dialogs.length = 0; document.getElementById('btn-forget').click(); true");
        ok("tabs: Forget warns about the balance", await waitFor(a, "window.__dialogs.some(d => /may be lost/.test(d.msg))", 3000));
        ok("tabs: Forget creates a replacement and the other tab adopts it",
          await waitFor(a, "localStorage.getItem('sumo.mine.feeSecret') && localStorage.getItem('sumo.mine.feeSecret') !== " + JSON.stringify(original), 3000)
          && await waitFor(b, "document.getElementById('fee-addr').textContent !== " + JSON.stringify(S.b58encode(Uint8Array.from(Buffer.from(original, "hex").subarray(32)))) + " && document.getElementById('fee-addr').textContent.length > 30", 3000)
          && (await addr(a)) === (await storedAddr(a)) && (await addr(b)) === (await storedAddr(a)));
        await sleep(200);
        ok("tabs: synced wallet shows its balance", await waitFor(b, "document.getElementById('fee-sol').textContent === '2 SOL'", 3000));

        await a.ev("localStorage.removeItem('sumo.mine.feeSecret'); true");
        ok("tabs: removing the wallet clears it in the other tab without creating another",
          await waitFor(b, "document.getElementById('fee-addr').textContent === 'Not created yet'", 3000)
          && (await stored(b)) === null);
        await openTemp(b);
        await b.ev("document.getElementById('btn-refresh').click(); true");
        ok("tabs: the user can create a new wallet after removal", await waitFor(b, "!!localStorage.getItem('sumo.mine.feeSecret')", 3000));
        ok("tabs: the first tab picks up that new wallet", await waitFor(a, "document.getElementById('fee-addr').textContent.length > 30", 3000));
        await a.close(); await b.close();
      }

      for (const action of ["remove", "replace", "remove while starting"]) {
        const p = await reviewPage("temp");
        const q = await openPage({ keepStorage: true, feeLamports: 2000000000 });
        await p.send("Page.bringToFront");
        // The mining tab must be visible to start; keep it visible as if the user switched back.
        await p.ev("Object.defineProperty(document, 'hidden', { value: false, configurable: true }); true");
        const label = "tabs: other tab " + action;
        if (action === "remove while starting") {
          await hold(p, "getGenesisHash");
          await start(p);
          ok(label + ": start is waiting", await waitFor(p, "window.__ctl.held", 3000));
        } else {
          await hold(p, "simulateTransaction");
          await start(p);
          const waiting = await waitFor(p, "window.__ctl.held");
        if (!waiting) console.error(await logs(p));
        ok(label + ": win is waiting before sending", waiting);
        }
        if (action === "replace") {
          await q.ev("(async () => { const k = await SumoSolana.generateKeypair(); localStorage.setItem('sumo.mine.feeSecret', [...k.secretKey].map(b => b.toString(16).padStart(2, '0')).join('')); return true; })()");
        } else {
          await q.ev("localStorage.removeItem('sumo.mine.feeSecret'); true");
        }
        await waitFor(p, action === "replace"
          ? "document.getElementById('fee-addr').textContent === " + JSON.stringify(await storedAddr(q))
          : "document.getElementById('fee-addr').textContent === 'Not created yet'", 3000);
        await releaseHeld(p);
        await sleep(300);
        ok(label + ": syncs the displayed fee wallet",
          (await addr(p)) === ((await stored(q)) ? await storedAddr(q) : "Not created yet"));
        ok(label + ": stops unsent temporary-wallet mining and sends nothing",
          await p.ev("document.getElementById('btn-stop').disabled") && (await sends(p)) === 0);
        await q.close(); await p.close();
      }

      {
        // An already-sent transaction keeps its lock until confirmation.
        const p = await reviewPage("temp");
        const q = await openPage({ keepStorage: true, feeLamports: 2000000000 });
        await p.send("Page.bringToFront");
        await p.ev("Object.defineProperty(document, 'hidden', { value: false, configurable: true }); true");
        await hold(p, "getSignatureStatuses");
        await start(p);
        ok("tabs: temporary-wallet win is sent and awaiting confirmation", await waitFor(p, "window.__ctl.held"));
        await q.ev("localStorage.removeItem('sumo.mine.feeSecret'); true");
        ok("tabs: sent win receives the storage change", await waitFor(p, "document.getElementById('fee-addr').textContent === 'Not created yet'", 3000));
        ok("tabs: sent win stays locked and is not sent again",
          (await sends(p)) === 1 && await p.ev("document.getElementById('btn-start').disabled"));
        await releaseHeld(p);
        ok("tabs: sent win still confirms", await waitFor(p, "(window.__logHistory || []).some(t => /Block confirmed/.test(t))", 5000));
        await q.close(); await p.close();
      }

      {
        const p = await openPage({ storage: { "sumo.mine.feeSecret": "unreadable" }, confirmAnswer: false });
        ok("tabs: unreadable saved wallet is not overwritten on load",
          (await stored(p)) === "unreadable" && /could not be read/.test(await logs(p)));
        await p.close();
      }

      {
        const p = await reviewPage("wallet");
        await start(p);
        await waitFor(p, "window.__wallet.signRequests.length === 1");
        const q = await openPage({ keepStorage: true });
        await q.ev("(async () => { const k = await SumoSolana.generateKeypair(); localStorage.setItem('sumo.mine.feeSecret', [...k.secretKey].map(b => b.toString(16).padStart(2, '0')).join('')); return true; })()");
        await waitFor(p, "document.getElementById('fee-addr').textContent.length > 30", 3000);
        ok("tabs: changing the temporary wallet does not stop connected-wallet mining",
          await p.ev("!document.getElementById('btn-stop').disabled"));
        await q.close(); await p.close();
      }

      {
        const p = await openPage({});
        const tab = async (shift) => {
          await p.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 });
          await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 });
          return await p.ev("document.activeElement && document.activeElement.id || document.activeElement.tagName");
        };
        const inside = () => p.ev("document.getElementById('settings-dialog').contains(document.activeElement)");
        await p.ev("document.getElementById('btn-settings').focus(); document.getElementById('btn-settings').click(); true");
        ok("settings focus: starts on Close", (await p.ev("document.activeElement.id")) === "btn-settings-close");
        await tab(true);
        ok("settings focus: Shift+Tab from first control wraps to the closed backup section",
          await p.ev("document.activeElement === document.querySelector('#temp-wallet > summary')"));
        await tab(false);
        ok("settings focus: Tab from last control wraps to Close", (await p.ev("document.activeElement.id")) === "btn-settings-close");
        await p.ev("document.getElementById('temp-wallet').open = true; true");
        await waitFor(p, "!!localStorage.getItem('sumo.mine.feeSecret')", 3000);
        let allInside = true;
        const seen = new Set();
        for (let i = 0; i < 25; i++) { await tab(false); seen.add(await p.ev("document.activeElement.id")); if (!(await inside())) allInside = false; }
        for (let i = 0; i < 25; i++) { await tab(true); if (!(await inside())) allInside = false; }
        ok("settings focus: repeated Tab and Shift+Tab stay inside the expanded dialog",
          allInside && seen.has("btn-forget") && seen.has("thread-range"));
        await p.ev("document.getElementById('btn-connect-main').focus(); true");
        ok("settings focus: focus moved outside returns to the dialog", await inside());
        await p.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        ok("settings focus: Escape closes and restores focus",
          await p.ev("document.getElementById('settings-backdrop').hidden && document.activeElement.id === 'btn-settings'"));
        await p.close();
      }
    }


    // ---------------- first-win note, approval outcomes, recent blocks, your blocks ----------------
    {
      const ATA1 = S.associatedTokenAddress(ADDR1, MINT).addressStr;
      const noteText = (p) => p.ev("(() => { const n = document.getElementById('first-win-note'); return n.hidden ? null : n.textContent; })()");
      // No wallet and no payout: no note
      let p = await openPage({});
      ok("first-win note: hidden when no wallet is connected", (await noteText(p)) === null);
      ok("your blocks: hidden when no wallet is connected", (await p.ev("document.getElementById('your-blocks').hidden")) === true);
      await p.close();

      // Connected wallet with no $SUMO token account: note shown
      p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }, { ataMissingFor: ATA1, configAddr: CONFIG }));
      await clickConnect(p, "Mock Phantom");
      await waitFor(p, "!document.getElementById('first-win-note').hidden", 5000);
      const note = await noteText(p);
      ok("first-win note: shown when the connected wallet has no $SUMO account (" + note + ")",
        !!note && /one-time deposit of about 0\.00075 SOL/.test(note) && /stays in your own account/.test(note) && /Later wins only pay the tiny network fee/.test(note));
      ok("first-win note: plain text, no banned word", !!note && !/nonc/i.test(note));
      await p.ev("document.getElementById('btn-wallet-disconnect').click()");
      await sleep(500);
      ok("first-win note: hidden again after disconnect", (await noteText(p)) === null);
      await p.close();

      // Connected wallet that already has a $SUMO account: note hidden
      p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }, { ataMissingFor: "none", configAddr: CONFIG }));
      await clickConnect(p, "Mock Phantom");
      await sleep(800);
      ok("first-win note: hidden when the wallet already has a $SUMO account", (await noteText(p)) === null);
      await p.close();

      // Win path: the note is logged before the wallet is asked to approve
      p = await openPage(miningCfg({ pubkeys: PUBKEYS, sign: "reject", wallets: [phantom()] }, { ataMissingFor: ATA1, configAddr: CONFIG }));
      await clickConnect(p, "Mock Phantom");
      await p.ev("document.getElementById('btn-start').click()");
      const asked = await waitFor(p, "window.__wallet.signRequests.length >= 1");
      ok("first-win note: logged before the approval request on a first win", asked && /one-time deposit of about 0\.00075 SOL/.test(await logs(p)));
      await p.ev("document.getElementById('btn-stop').click()");
      await p.close();
    }
    for (const [mode, re, want] of [
      ["closed", /approval was closed/, "The wallet approval was closed, so this block wasn't claimed. Nothing was sent. Still mining…"],
      ["timeout", /approval timed out/, "The wallet approval timed out, so this block wasn't claimed. Nothing was sent. Still mining…"],
    ]) {
      const p = await openPage(miningCfg({ pubkeys: PUBKEYS, sign: mode, wallets: [phantom()] }));
      await clickConnect(p, "Mock Phantom");
      await p.ev("document.getElementById('btn-start').click()");
      const seen = await waitFor(p, "(window.__logHistory || []).some(t => " + re + ".test(t))");
      ok(mode + " approval is logged plainly", seen);
      ok(mode + " approval message is shown on the page",
        (await p.ev("window.__approvalSeen || []")).includes(want));
      ok(mode + " approval sends nothing", !(await calls(p)).some((c) => c.method === "sendTransaction"));
      const again = await waitFor(p, "window.__wallet.signRequests.length >= 2", 10000);
      ok("mining carries on after a " + mode + " approval (next win asks again)", again);
      await p.ev("document.getElementById('btn-stop').click()");
      await p.close();
    }
    {
      const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "devnet_block_history.json"), "utf8")).transactions;
      const feedSigs = fx.map((x) => ({ signature: x.signature, err: x.meta.err, blockTime: x.blockTime, slot: x.slot }));
      const feedTxs = {};
      for (const x of fx) feedTxs[x.signature] = { blockTime: x.blockTime, slot: x.slot, meta: x.meta };
      const rows = (p, id) => p.ev("[...document.querySelectorAll('#" + id + " li')].map(li => li.textContent.replace(/\\s+/g, ' ').trim())");
      const status = (p, id) => p.ev("document.getElementById('" + id + "').textContent");

      // Feed with real devnet fixtures
      let p = await openPage({ feed: "fixture", feedSigs, feedTxs });
      const loaded = await waitFor(p, "document.querySelectorAll('#feed-list li').length > 0", 8000);
      let r = await rows(p, "feed-list");
      await waitFor(p, "document.querySelectorAll('#feed-list li').length === 5", 8000);
      r = await rows(p, "feed-list");
      ok("feed: lists recent mined blocks from the config account (" + r.length + ")", loaded && r.length === 5);
      ok("feed: newest block first, with block number and reward", /^Block #80/.test(r[0]) && /20 SUMO/.test(r[0]) && /^Block #76/.test(r[4]));
      ok("feed: skips transactions that are not mined blocks", !r.some((t) => /Block #undefined/.test(t)));
      ok("feed: miner links go to the devnet explorer", (await p.ev("[...document.querySelectorAll('#feed-list a')].every(a => /^https:\\/\\/explorer\\.solana\\.com\\/address\\/[1-9A-HJ-NP-Za-km-z]+\\?cluster=devnet$/.test(a.href) && a.rel === 'noopener noreferrer')")) === true);
      ok("feed: status cleared once blocks are shown", (await status(p, "feed-status")) === "");
      ok("feed: asks only for the latest 10 config transactions", (await calls(p)).some((c) => c.method === "getSignaturesForAddress" && c.params[0] === CONFIG && c.params[1].limit === 10));
      const txCalls = (await calls(p)).filter((c) => c.method === "getTransaction").length;
      ok("feed: fetches each transaction once (" + txCalls + ")", txCalls === fx.length);
      ok("feed: saves a cache for the next visit", !!(await p.ev("localStorage.getItem('sumo.mine.blockCache.v3')")));
      ok("feed: your blocks stays hidden with no wallet", (await p.ev("document.getElementById('your-blocks').hidden")) === true);
      await p.close();

      const B = require(path.join(DOCS, "mine", "blocks.js"));
      // Progressive display and migration of the old cache
      p = await openPage({ feed: "fixture", feedSigs, feedTxs, feedSpacing: 250 });
      const firstRow = await waitFor(p, "document.querySelectorAll('#feed-list li').length > 0", 8000);
      const partial = (await rows(p, "feed-list")).length;
      ok("feed: shows the first block before the rest have loaded (" + partial + ")", firstRow && partial >= 1 && partial < 5);
      await waitFor(p, "document.querySelectorAll('#feed-list li').length === 5", 8000);
      ok("feed: later blocks fill in progressively", (await rows(p, "feed-list")).length === 5);
      await p.close();

      // Old caches (v1 and v2) may hold fake blocks from other programs: drop them and reload from devnet.
      const poisoned = (bump) => {
        const c = { bySig: {}, blocks: [] };
        for (const x of fx) {
          const b = B.parseMinedTransaction({ blockTime: x.blockTime, meta: x.meta }, x.signature);
          c.bySig[x.signature] = b;
          if (b) c.blocks.push(b);
        }
        const fake = Object.assign({}, c.blocks[0], { block: "999" });
        c.blocks.unshift(fake);
        if (bump) for (const b of c.blocks) if (b.block !== "999") b.block = String(BigInt(b.block) + 1n);
        return c;
      };
      for (const oldKey of ["sumo.mine.blockCache.v1", "sumo.mine.blockCache.v2"]) {
        p = await openPage({ feed: "fixture", feedSigs, feedTxs,
          storage: { [oldKey]: JSON.stringify(poisoned(oldKey.endsWith("v1"))) } });
        await waitFor(p, "localStorage.getItem('sumo.mine.blockCache.v3') !== null && document.querySelectorAll('#feed-list li').length === 5", 8000);
        r = await rows(p, "feed-list");
        const tag = oldKey.slice(-2);
        ok("feed: " + tag + " cache with a fake block #999 is dropped, real blocks #80 to #76 load",
          r.length === 5 && /^Block #80/.test(r[0]) && /^Block #76/.test(r[4]) && !r.some((t) => /#999/.test(t)));
        ok("feed: " + tag + " cache is removed and its transactions are downloaded again",
          (await calls(p)).filter((c) => c.method === "getTransaction").length === fx.length
          && (await p.ev("localStorage.getItem('" + oldKey + "')")) === null
          && !/999/.test(await p.ev("localStorage.getItem('sumo.mine.blockCache.v3') || ''")));
        await p.close();
      }

      // Fresh entries with an invalid signature are not shown or linked.
      {
        const badSig = "bad/../<script>";
        p = await openPage({ feed: "fixture", feedSigs: [{ signature: badSig, err: null }].concat(feedSigs),
          feedTxs: Object.assign({ [badSig]: feedTxs[feedSigs[0].signature] }, feedTxs) });
        await waitFor(p, "document.querySelectorAll('#feed-list li').length === 5", 8000);
        await new Promise((res) => setTimeout(res, 800));
        r = await rows(p, "feed-list");
        const hrefs = await p.ev("[...document.querySelectorAll('#feed-list a, #your-blocks-list a')].map(a => a.getAttribute('href')).join(' ')");
        ok("feed: a fresh entry with an invalid signature is not shown (" + r.length + " rows)", r.length === 5 && /^Block #80/.test(r[0]));
        ok("feed: no link contains the invalid signature", !/bad|<script|\.\.\//.test(hrefs));
        await p.close();
      }

      // Empty
      p = await openPage({ feed: "empty" });
      await waitFor(p, "/No mined blocks/.test(document.getElementById('feed-status').textContent)", 8000);
      ok("feed: empty state says no mined blocks were found", (await status(p, "feed-status")) === "No mined blocks found in the latest devnet transactions.");
      await p.close();

      // Error (rate limited)
      p = await openPage({ feed: "error" });
      await waitFor(p, "/could not|rate-limiting/.test(document.getElementById('feed-status').textContent)", 8000);
      ok("feed: error state explains devnet rate limiting", /rate-limiting/.test(await status(p, "feed-status")));
      await p.close();

      // Broken cache must not break the page
      p = await openPage({ configB64: configB64(78), feed: "empty", storage: { "sumo.mine.blockCache.v3": "{\"blocks\":[{\"block\":\"abc\",\"miner\":\"x\"}],\"bySig\":{}}" } });
      await sleep(1500);
      const bootLog = await logs(p);
      ok("feed: a damaged cache is ignored and the chain still loads", /Loaded block #/.test(bootLog) && !/ERROR/.test(bootLog)
        && (await p.ev("document.getElementById('feed-status').textContent")) === "No mined blocks found in the latest devnet transactions.");
      await p.close();

      // Your blocks: wallet that mined blocks 76 and 77 in the fixture
      const miner = "FyqyVaUTEkb9r3yWQG52Dfiq8tKBU6fj2BEHNmmzKb3J";
      const cache = { bySig: {}, blocks: [] };
      for (const x of fx) { const b = B.parseMinedTransaction({ blockTime: x.blockTime, meta: x.meta }, x.signature); cache.bySig[x.signature] = b; if (b) cache.blocks.push(b); }
      p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }, { feed: "fixture", feedSigs, feedTxs,
        storage: { "sumo.mine.blockCache.v3": JSON.stringify(cache) } }));
      await clickConnect(p, "Mock Phantom");
      await waitFor(p, "!document.getElementById('your-blocks').hidden", 5000);
      ok("your blocks: shown once a wallet is connected", (await p.ev("document.getElementById('your-blocks').hidden")) === false);
      await waitFor(p, "document.getElementById('your-blocks-status').textContent !== '' && !/Loading/.test(document.getElementById('your-blocks-status').textContent)", 8000);
      ok("your blocks: empty state for a wallet with no recent wins", /None of this wallet's blocks are in the recent history checked/.test(await status(p, "your-blocks-status")));
      ok("your blocks: uses already loaded data without extra transaction requests",
        (await calls(p)).filter((c) => c.method === "getTransaction" || c.method === "getSignaturesForAddress").length === 1);
      ok("your blocks: explains the history limit", /latest 10/.test(await status(p, "your-blocks-note")));
      await p.close();

      // Your blocks with wins: cache entries credited to the mock wallet's address
      for (const b of cache.blocks) if (b.miner === miner) b.miner = ADDR1;
      p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }, { feed: "fixture", feedSigs: [], feedTxs: {},
        storage: { "sumo.mine.blockCache.v3": JSON.stringify(cache) } }));
      await clickConnect(p, "Mock Phantom");
      await waitFor(p, "document.querySelectorAll('#your-blocks-list li').length > 0", 8000);
      r = await rows(p, "your-blocks-list");
      ok("your blocks: lists this wallet's blocks (" + r.join(" | ") + ")", r.length === 2 && /^Block #77/.test(r[0]) && /^Block #76/.test(r[1]));
      ok("your blocks: summary counts blocks and SUMO", (await status(p, "your-blocks-summary")) === "2 blocks, 40 SUMO");
      ok("your blocks: rows link to the transaction on devnet", (await p.ev("[...document.querySelectorAll('#your-blocks-list a')].every(a => a.href.startsWith('https://explorer.solana.com/tx/') && a.href.endsWith('?cluster=devnet'))")) === true);
      await p.close();

      // Your blocks error state
      p = await openPage(miningCfg({ pubkeys: PUBKEYS, wallets: [phantom()] }, { feed: "error" }));
      await clickConnect(p, "Mock Phantom");
      await waitFor(p, "/rate-limiting/.test(document.getElementById('your-blocks-status').textContent)", 8000);
      ok("your blocks: error state explains devnet rate limiting", /rate-limiting/.test(await status(p, "your-blocks-status")));
      await p.close();
    }

  } finally {
    try { ws.close(); } catch (_) {}
    proc.kill("SIGKILL");
    srv.close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
  }
  console.log("browser miner behaviour checks: " + passed + " passed");
}
main().catch((e) => { console.error(e); process.exit(1); });
