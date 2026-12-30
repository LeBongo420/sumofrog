#!/usr/bin/env python3
"""Generate docs/mine/index.html using the same fonts/CSS as the rest of the site."""
import base64
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import build_site as b

FONTS = b.FONTS
CSS = b.CSS
NOTICE_LONG = b.NOTICE_LONG
GITHUB = b.GITHUB
X_URL = b.X_URL

def font_face(family, file, weight):
    data = base64.b64encode(open(os.path.join(FONTS, file), "rb").read()).decode()
    return (f'@font-face {{ font-family:"{family}"; src:url(data:font/woff2;base64,{data}) format("woff2"); '
            f'font-weight:{weight}; font-display:swap; }}')

EXTRA = """
.mine-banner { margin: 20px 0 0; padding: 14px 16px; border: 1px solid var(--violet); border-left: 6px solid var(--violet);
  border-radius: 10px; background: #141028; color: #fff; font: 600 14px/1.45 "JetBrains Mono", monospace; letter-spacing: .04em; }
.panel { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 22px 24px; margin: 0 0 18px; }
.panel h2 { font-size: 20px; margin: 0 0 12px; }
.panel p.help { color: var(--mute); font-size: 15px; margin: 0 0 14px; }
.field { display: flex; flex-direction: column; gap: 8px; margin: 0 0 12px; }
.field label { font: 600 13px/1 "JetBrains Mono", monospace; letter-spacing: .06em; color: var(--mute); text-transform: uppercase; }
.field input[type=text], .field input[type=url] {
  font: 500 15px/1.4 "JetBrains Mono", monospace; padding: 12px 14px; border-radius: 10px;
  border: 1px solid var(--line); background: var(--bg2); color: #fff; width: 100%; }
.field input:focus { border-color: var(--teal); outline: none; }
.err { color: #fff; background: #3a1520; border: 1px solid #ff6b8a; border-left: 6px solid #ff6b8a;
  border-radius: 8px; padding: 10px 12px; font-size: 14px; margin: 8px 0; }
.confirm { border: 2px solid var(--teal); background: #0a1c19; border-radius: 12px; padding: 16px; margin-top: 10px; }
.confirm code, .mono, .addr {
  font: 600 14px/1.5 "JetBrains Mono", monospace; word-break: break-all; color: #fff; display: block; }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.btn[disabled] { opacity: .45; cursor: not-allowed; }
.btn.danger { border-color: #ff6b8a; color: #ffd0da; }
.btn.danger:hover { border-color: #ff8aa3; color: #fff; }
.btn.go { font-size: 18px; padding: 16px 28px; }
.tele { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 18px 0; }
.tele .card { background: var(--bg2); border: 1px solid var(--line); border-radius: 12px; padding: 16px; }
.tele .card .k { font: 600 12px/1 "JetBrains Mono", monospace; letter-spacing: .08em; color: var(--mute); text-transform: uppercase; }
.tele .card .v { font: 700 22px/1.2 "JetBrains Mono", monospace; color: #fff; margin-top: 8px; word-break: break-word; }
#status-badge { display: inline-flex; align-items: center; gap: 8px; font: 700 14px/1 "JetBrains Mono", monospace;
  letter-spacing: .06em; padding: 10px 14px; border-radius: 999px; border: 2px solid var(--line); background: var(--bg2); }
#status-badge[data-state="idle"] { border-color: var(--line); }
#status-badge[data-state="mining"] { border-color: var(--teal); box-shadow: 0 0 0 1px var(--teal); }
#status-badge[data-state="submit"] { border-color: var(--violet); }
#status-badge[data-state="paused"] { border-color: #e6c35c; }
#status-badge[data-state="error"] { border-color: #ff6b8a; }
.bg-notice { margin: 12px 0; padding: 12px 14px; border: 2px dashed #e6c35c; border-radius: 10px;
  background: #241c08; color: #fff; font-weight: 600; }
.activity { list-style: none; margin: 0; padding: 0; max-height: 280px; overflow: auto; border: 1px solid var(--line);
  border-radius: 12px; background: var(--bg2); }
.activity li { padding: 10px 14px; border-bottom: 1px solid #1b2133; font-size: 14px; color: var(--mute); }
.activity li:last-child { border-bottom: 0; }
.activity .log-tag { color: var(--teal); font: 600 12px/1 "JetBrains Mono", monospace; }
.activity a { margin-left: 6px; }
details.adv { margin-top: 18px; border: 1px solid var(--line); border-radius: 12px; padding: 12px 16px; background: var(--bg2); }
details.adv summary { cursor: pointer; font-weight: 650; color: #fff; }
.reason { color: var(--mute); font-size: 14px; margin: 8px 0 0; min-height: 1.2em; }
.wallet-list { display: flex; flex-wrap: wrap; gap: 10px; margin: 4px 0 12px; }
.wallet-list .btn { font-size: 17px; padding: 14px 22px; }
.wallet-note { margin: 12px 0 0; padding: 12px 14px; border: 2px solid #fff; border-radius: 10px; background: #0d1220;
  color: #fff; font-weight: 600; }
.wallet-help { margin: 12px 0 0; padding: 12px 16px; border: 2px dashed #e6c35c; border-radius: 10px; background: #241c08; color: #fff; }
.wallet-help strong { display: block; margin-bottom: 6px; }
.wallet-help ol { margin: 0; padding-left: 22px; }
.wallet-help li { margin: 4px 0; }
.wallet-state { display: inline-block; font: 700 14px/1 "JetBrains Mono", monospace; letter-spacing: .06em;
  padding: 8px 12px; border-radius: 999px; border: 2px solid var(--line); background: var(--bg2); color: #fff; margin: 0 0 10px; }
.wallet-state[data-state="connected"] { border-color: var(--teal); box-shadow: 0 0 0 1px var(--teal); }
.wallet-connected { border: 2px solid var(--teal); background: #0a1c19; border-radius: 12px; padding: 16px; }
.mode-note { font: 600 14px/1.45 "JetBrains Mono", monospace; color: #fff; margin: 8px 0 0; }
details.adv.temp-wallet { margin: 0 0 18px; padding: 16px 18px; }
details.adv.temp-wallet > summary { font-size: 17px; }
details.adv.temp-wallet .panel { margin-top: 16px; }
.range-wrap { display: flex; align-items: center; gap: 14px; margin: 12px 0 4px; }
.range-wrap input[type=range] { flex: 1; }
/* Hero: the shared site CSS lays .hero > .inner out as a 2-column grid (text | art).
   This page has no art, so keep the eyebrow, title, intro and notice in one clean column. */
.mine-hero > .inner.mine-hero-inner { display: flex; flex-direction: column; align-items: flex-start; gap: 0; max-width: 1120px; }
.mine-hero .eyebrow { margin: 0 0 14px; color: #5ff0dc; }
.mine-hero h1 { margin: 0 0 18px; max-width: 820px; color: #fff; }
.mine-hero .lede { margin: 0 0 22px; max-width: 680px; color: #e3e7f2; }
.mine-hero .mine-banner { margin: 0; width: 100%; max-width: 680px; box-sizing: border-box; }
@media (max-width: 860px) {
  .mine-hero > .inner.mine-hero-inner { display: flex; flex-direction: column; }
}
@media (max-width: 520px) {
  .mine-hero .eyebrow { margin-bottom: 10px; }
  .mine-hero h1 { margin-bottom: 14px; }
  .mine-hero .lede { margin-bottom: 18px; font-size: 17px; }
}
@media (max-width: 800px) {
  .tele { grid-template-columns: 1fr 1fr; }
  .tele .card .v { font-size: 18px; }
}
@media (max-width: 520px) {
  .tele { grid-template-columns: 1fr; }
}
/* Wallet chooser (Jupiter-style connect). Self-contained classes prefixed wc-. */
.wallet-header-slot { margin-left: auto; position: relative; }
.wc-header { position: relative; }
.wc-header-btn { padding: 9px 16px; font-size: 15px; background: #fff; color: #05070c; border: 2px solid #fff; font-weight: 700; }
.wc-header-btn:hover { background: #dfe6f5; color: #000; }
.wc-menu { position: absolute; right: 0; top: calc(100% + 8px); min-width: 190px; background: #0d1220; border: 2px solid #fff;
  border-radius: 12px; padding: 6px; z-index: 40; box-shadow: 0 10px 30px rgba(0,0,0,.6); }
.wc-menu-item { display: block; width: 100%; text-align: left; background: transparent; color: #fff; border: 0; border-radius: 8px;
  padding: 11px 12px; font: 600 15px/1.2 Inter, sans-serif; cursor: pointer; }
.wc-menu-item:hover, .wc-menu-item:focus { background: #1c2438; outline: 2px solid #fff; }
.wc-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.72); z-index: 100; display: flex; align-items: center;
  justify-content: center; padding: 16px; }
.wc-backdrop[hidden] { display: none; }
.wc-dialog { width: 100%; max-width: 400px; max-height: calc(100vh - 32px); overflow: auto; background: #0b0f1a; color: #fff;
  border: 2px solid #fff; border-radius: 16px; padding: 18px; box-sizing: border-box; }
.wc-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 12px; }
.wc-title { margin: 0; font-size: 20px; color: #fff; }
.wc-close { background: #0b0f1a; color: #fff; border: 2px solid #fff; border-radius: 8px; padding: 7px 12px; font-weight: 700; cursor: pointer; }
.wc-status { margin: 0 0 12px; padding: 10px 12px; border: 2px solid #fff; border-radius: 10px; background: #141a2b; color: #fff; font-weight: 600; }
.wc-status[data-kind="error"], .wc-status[data-kind="cancelled"] { border-style: dashed; }
.wc-list { display: flex; flex-direction: column; gap: 8px; }
.wc-section { margin: 8px 0 0; font: 700 12px/1 "JetBrains Mono", monospace; letter-spacing: .08em; text-transform: uppercase; color: #c9d1e6; }
.wc-row-main { display: flex; align-items: center; gap: 12px; width: 100%; box-sizing: border-box; text-align: left; padding: 10px 12px;
  background: #141a2b; color: #fff; border: 1px solid #8a94ad; border-radius: 12px; font: 650 16px/1.2 Inter, sans-serif;
  text-decoration: none; cursor: pointer; }
.wc-row-main:hover, .wc-row-main:focus-visible { border-color: #fff; background: #1c2438; outline: 2px solid #fff; }
.wc-row-main[disabled] { cursor: not-allowed; border-style: dashed; color: #d5dbea; }
.wc-icon { width: 32px; height: 32px; border-radius: 8px; flex: none; object-fit: contain; }
.wc-letter { display: inline-flex; align-items: center; justify-content: center; background: #fff; color: #05070c; font-weight: 800; }
.wc-name { flex: 1; }
.wc-tags { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.wc-tag { font: 700 11px/1 "JetBrains Mono", monospace; letter-spacing: .05em; padding: 5px 8px; border-radius: 999px;
  border: 1px solid #fff; color: #fff; background: #0b0f1a; white-space: nowrap; }
.wc-reason { margin: 6px 2px 0; color: #fff; font-size: 13px; }
.wc-help { margin: 14px 0 0; color: #d5dbea; font-size: 13px; }
@media (max-width: 640px) {
  .bar { flex-wrap: wrap; gap: 10px; }
  .wc-dialog { padding: 14px; }
}
"""

fonts = (font_face("Inter", "Inter-latin.woff2", "400 700") + "\n"
         + font_face("JetBrains Mono", "JetBrainsMono-latin.woff2", "400 700"))

nav = (
  '<a href="../index.html">Home</a>'
  '<a href="../stats/">Stats</a>'
  '<a href="../mining-guide.html">Guide</a>'
)

body = f"""
<section class="hero mine-hero" style="padding-bottom:12px">
  <div class="inner mine-hero-inner">
    <p class="eyebrow">Hidden devnet test page</p>
    <h1 style="font-size:clamp(32px,4.5vw,48px)">Sumo Frog — Devnet Browser Miner</h1>
    <p class="lede">Mine test $SUMO in this tab. No download, no Python. Connect your own wallet: it pays the tiny
      devnet fees and receives the mined $SUMO.</p>
    <div class="mine-banner" role="note">DEVNET ONLY · TEST COINS · NO MONETARY VALUE</div>
  </div>
</section>

<div class="inner" style="padding-bottom:48px">
  <div class="panel" id="step-wallet">
    <h2>Step 1 — Connect your wallet</h2>
    <p class="help">Connect a Solana wallet such as Phantom, Solflare or Backpack. Your connected wallet pays the tiny
      <strong>devnet</strong> transaction fees and, by default, receives the mined test $SUMO. This page never sees your
      seed phrase or private key.</p>
    <div id="wallet-disconnected">
      <button type="button" class="btn primary go" id="btn-connect-main">Connect</button>
    </div>
    <div id="wallet-connected" class="wallet-connected" hidden>
      <span class="wallet-state" id="wallet-state" data-state="connected">[CONNECTED]</span>
      <p class="help" style="margin-bottom:6px">Connected wallet: <strong id="wallet-name"></strong></p>
      <code id="wallet-addr" class="addr"></code>
      <p class="help" style="margin:10px 0 6px">Rewards go to</p>
      <code id="wallet-reward" class="addr"></code>
      <div class="tele" style="margin-top:14px">
        <div class="card"><div class="k">Connected wallet SOL (devnet)</div><div class="v" id="wallet-sol">—</div></div>
        <div class="card"><div class="k">Reward wallet SUMO</div><div class="v" id="wallet-sumo">—</div></div>
      </div>
      <div class="row">
        <button type="button" class="btn" id="btn-wallet-faucet">Open Devnet Faucet</button>
        <button type="button" class="btn" id="btn-wallet-refresh">Refresh balances</button>
        <button type="button" class="btn" id="btn-wallet-disconnect">Disconnect wallet</button>
      </div>
      <p class="reason" id="wallet-low" hidden>Not enough devnet SOL in the connected wallet to pay fees. Use the faucet, then Refresh balances.</p>
    </div>
    <div id="wallet-error" class="err" style="display:none"></div>
    <p class="wallet-note" role="note">Heads up: your wallet will ask you to approve each block you win.
      Mining pauses while it waits for your approval.</p>
  </div>

  <details class="adv temp-wallet" id="temp-wallet">
    <summary>Advanced: use a temporary browser wallet instead</summary>
    <p class="help" style="margin-top:12px">Only needed if you can't connect a wallet. While a wallet is connected above,
      mining uses the connected wallet and this section is ignored.</p>
  <div class="panel" id="step-payout">
    <h2>Temporary wallet, part A — Payout address</h2>
    <p class="help">Paste your wallet's <strong>PUBLIC</strong> address. Never paste a seed phrase, private key, or key file.
      Mined $SUMO goes here.</p>
    <div class="field">
      <label for="payout-input">Public wallet address</label>
      <input id="payout-input" type="text" autocomplete="off" spellcheck="false" placeholder="Your Solana public address">
    </div>
    <div id="payout-error" class="err" style="display:none"></div>
    <div class="row">
      <button type="button" class="btn primary" id="btn-payout-check">Check address</button>
    </div>
    <div id="payout-confirm" class="confirm" hidden>
      <p style="margin:0 0 8px;color:var(--mute)">Confirm this exact payout address:</p>
      <code id="payout-confirm-addr" class="addr"></code>
      <div class="row" style="margin-top:12px">
        <button type="button" class="btn primary" id="btn-payout-confirm">Confirm payout address</button>
        <button type="button" class="btn" id="btn-payout-cancel">Cancel</button>
      </div>
    </div>
    <div id="payout-saved" hidden>
      <p class="help" style="margin-bottom:6px">Saved payout address</p>
      <code id="payout-saved-addr" class="addr"></code>
      <div class="row" style="margin-top:12px">
        <button type="button" class="btn" id="btn-payout-change">Change</button>
      </div>
    </div>
  </div>

  <div class="panel" id="step-fee">
    <h2>Temporary wallet, part B — Fee wallet</h2>
    <p class="help">This temporary browser wallet only pays tiny <strong>devnet</strong> transaction fees.
      Your $SUMO rewards go straight to your payout address above. Never send real money here.</p>
    <div class="field">
      <label>Fee wallet address</label>
      <code id="fee-addr" class="addr">…</code>
    </div>
    <div class="row">
      <button type="button" class="btn" id="btn-copy-fee">Copy address</button>
      <button type="button" class="btn" id="btn-faucet">Open Devnet Faucet</button>
      <button type="button" class="btn" id="btn-refresh">Refresh balances</button>
      <button type="button" class="btn" id="btn-sweep">Sweep leftover test SOL</button>
      <button type="button" class="btn danger" id="btn-forget">Forget fee wallet</button>
    </div>
    <div class="tele" style="margin-top:16px">
      <div class="card"><div class="k">Fee wallet SOL</div><div class="v" id="fee-sol">—</div></div>
      <div class="card"><div class="k">Payout wallet SUMO</div><div class="v" id="payout-sumo">—</div></div>
      
    </div>
  </div>

  </details>

  <div class="panel" id="step-mine">
    <h2>Step 2 — Live mining console</h2>
    <p class="mode-note" id="mode-note">Mode: no wallet connected yet.</p>
    <div class="row" style="margin:4px 0 8px"><div class="card"><div class="k">Status</div><div class="v" style="font-size:14px"><span id="status-badge" data-state="idle">[IDLE]</span></div></div></div>
    <div id="bg-notice" class="bg-notice" hidden>This tab is in the background. Browsers throttle background tabs — hash rate will drop or pause. Bring this tab to the front to mine at full speed.</div>
    <div class="row" style="margin:8px 0 4px">
      <button type="button" class="btn primary go" id="btn-start">Start Mining</button>
      <button type="button" class="btn" id="btn-stop" disabled>Stop Mining</button>
    </div>
    <div id="approval-notice" class="bg-notice" role="status" hidden>[WAITING FOR WALLET] Take your time to approve this block. Press Stop Mining to cancel this request. If you cancel, any later approval will be ignored. If the page does not respond, reload it.</div>
    <p class="reason" id="start-reason"></p>
    <div class="range-wrap">
      <label for="thread-range" style="font:600 13px/1 'JetBrains Mono',monospace;color:var(--mute);letter-spacing:.06em;text-transform:uppercase">Threads</label>
      <input id="thread-range" type="range" min="1" max="4" value="2">
      <span id="thread-label" class="mono" style="min-width:4.5em">2 / 4</span>
    </div>
    <div class="tele">
      <div class="card"><div class="k">Hash rate</div><div class="v" id="hash-rate">0 H/s</div></div>
      <div class="card"><div class="k">Guesses this session</div><div class="v" id="guess-num">0</div></div>
      <div class="card"><div class="k">Devnet block #</div><div class="v" id="block-num">—</div></div>
      <div class="card"><div class="k">Difficulty</div><div class="v" id="difficulty">—</div></div>
      <div class="card"><div class="k">Mined supply</div><div class="v" id="supply">—</div></div>
      <div class="card"><div class="k">Network</div><div class="v" style="font-size:16px">devnet</div></div>
    </div>
    <h3 class="sub">Activity log</h3>
    <ul class="activity" id="activity" aria-live="polite"></ul>

    <details class="adv" id="advanced">
      <summary>Advanced</summary>
      <div class="field" style="margin-top:14px">
        <label for="rpc-input">Custom Devnet RPC URL</label>
        <input id="rpc-input" type="url" spellcheck="false" placeholder="https://api.devnet.solana.com">
      </div>
      <div class="row">
        <button type="button" class="btn" id="btn-rpc-save">Save RPC</button>
        <button type="button" class="btn" id="btn-bench">Run local speed benchmark (5s)</button>
      </div>
      <p id="bench-result" class="reason"></p>
    </details>
  </div>
</div>
"""

html = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Devnet Browser Miner: Sumo Frog ($SUMO)</title>
<meta name="robots" content="noindex,nofollow">
<link rel="icon" type="image/png" sizes="32x32" href="../favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="../favicon-16.png">
<link rel="apple-touch-icon" href="../apple-touch-icon.png">
<style>{fonts}
{CSS}{EXTRA}</style></head>
<body><a class="skip" href="#main">Skip to content</a>
<header class="site"><div class="bar"><a class="brand" href="../index.html"><img src="../sumo_logo.png" alt="$SUMO logo: a navy coin with a cream sumo belt knot" width="40" height="40"><span>SUMO FROG</span></a>
<nav aria-label="Main">{nav}</nav><span class="chip">DEVNET</span><span id="wallet-header-slot" class="wallet-header-slot"></span></div></header>
<main id="main">
{body}
</main>
<footer class="site"><div class="inner"><div class="notice big" role="note"><strong class="tagline">NOTICE</strong><p>{NOTICE_LONG}</p></div>
<p class="made">Hidden test page · Author: lebongo420 · <a href="{X_URL}">@lebongo420</a> · <a href="{GITHUB}">GitHub</a> · Coin logo by Pixy</p></div></footer>
<script src="../stats/sumo_config.js"></script>
<script src="sha256.js"></script>
<script src="solana.js"></script>
<script src="wallet-connect.js"></script>
<script src="mine.js"></script>
</body></html>
"""

out = os.path.join(ROOT, "docs", "mine", "index.html")
os.makedirs(os.path.dirname(out), exist_ok=True)
open(out, "w", encoding="utf-8").write(html)
print("wrote", out, "bytes", len(html))
