#!/usr/bin/env node
"use strict";
// Headless-Chrome behaviour checks for the hidden devnet browser miner (docs/mine/).
// Serves docs/ on 127.0.0.1 and mocks every RPC call inside the page, so nothing leaves this machine.
// Needs google-chrome (or chromium) and Node 22+ (global WebSocket). Skips with exit 0 if Chrome is missing.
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
const MOCK = "(async () => {})();\n(() => {\n    const cfg = __CFG__;\n    window.__rpcCalls = [];\n    window.__dialogs = [];\n    window.__opened = [];\n    if (cfg.breakStorage) {\n      Object.defineProperty(window, \"localStorage\", { get() { throw new DOMException(\"blocked\", \"SecurityError\"); } });\n    } else if (!sessionStorage.getItem(\"__seeded\")) {\n      localStorage.clear();\n      for (const [k, v] of Object.entries(cfg.storage || {})) localStorage.setItem(k, v);\n      sessionStorage.setItem(\"__seeded\", \"1\");\n    }\n    window.confirm = (msg) => { window.__dialogs.push({ type: \"confirm\", msg: String(msg) }); return cfg.confirmAnswer !== false; };\n    window.alert = (msg) => { window.__dialogs.push({ type: \"alert\", msg: String(msg) }); };\n    window.open = (url, target, features) => { window.__opened.push({ url, target, features }); return null; };\n    const reply = (result) => Promise.resolve(new Response(JSON.stringify({ jsonrpc: \"2.0\", id: 1, result }), { status: 200, headers: { \"Content-Type\": \"application/json\" } }));\n    window.fetch = (url, opts) => {\n      if (!opts || !opts.body) return Promise.reject(new Error(\"unexpected fetch \" + url));\n      const body = JSON.parse(opts.body);\n      window.__rpcCalls.push({ url: String(url), method: body.method });\n      switch (body.method) {\n        case \"getGenesisHash\": return reply(String(url).includes(\"mainnet\") ? cfg.mainnetHash : cfg.devnetHash);\n        case \"getBalance\": return cfg.balanceFails ? Promise.reject(new Error(\"offline\")) : reply({ value: cfg.feeLamports });\n        case \"getAccountInfo\": return reply({ value: null });\n        case \"getTokenAccountBalance\": return Promise.reject(new Error(\"no token account\"));\n        case \"getLatestBlockhash\": return reply({ value: { blockhash: \"11111111111111111111111111111111\", lastValidBlockHeight: 1 } });\n        case \"sendTransaction\": return reply(\"5\".repeat(64));\n        case \"getSignatureStatuses\": return reply({ value: [cfg.sweepStatus || null] });\n        default: return reply(null);\n      }\n    };\n})();\n";
function mockScript(cfg) { return MOCK.replace("__CFG__", () => JSON.stringify(cfg)); }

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
    await s("Page.navigate", { url: "http://127.0.0.1:" + port + "/mine/" });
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
    return { ev, close: () => cdp.send("Target.closeTarget", { targetId }) };
  }
  const logs = (p) => p.ev("[...document.querySelectorAll('#activity li')].map(li => li.textContent).join('\\n')");
  const calls = (p) => p.ev("window.__rpcCalls");

  try {
    {
      const p = await openPage({ feeLamports: 1500000000 });
      const fee = await p.ev("document.getElementById('fee-sol').textContent + '|' + document.getElementById('fee-sol').dataset.lamports");
      ok("fee wallet SOL shown with no payout saved (" + fee + ")", fee === "1.500000 SOL|1500000000");
      ok("fee balance fetched with no payout saved", (await calls(p)).some((c) => c.method === "getBalance"));
      await p.ev("document.getElementById('btn-forget').click()");
      await sleep(400);
      const d = await p.ev("window.__dialogs");
      ok("forget warns about leftover SOL with no payout saved", d.length === 1 && /1\.500000 SOL/.test(d[0].msg) && /may be lost/.test(d[0].msg));
      await p.close();
    }
    {
      const p = await openPage({ feeLamports: 0 });
      await p.ev("delete document.getElementById('fee-sol').dataset.lamports; window.__rpcCalls.length = 0; document.getElementById('btn-forget').click()");
      await sleep(400);
      ok("forget refetches an unknown fee balance", (await calls(p)).some((c) => c.method === "getBalance"));
      const d = await p.ev("window.__dialogs");
      ok("forget with zero balance asks the plain question", d.length === 1 && /^Forget this temporary fee wallet/.test(d[0].msg));
      await p.close();
    }
    {
      const p = await openPage({ balanceFails: true });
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
  } finally {
    try { ws.close(); } catch (_) {}
    proc.kill("SIGKILL");
    srv.close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
  }
  console.log("browser miner behaviour checks: " + passed + " passed");
}
main().catch((e) => { console.error(e); process.exit(1); });
