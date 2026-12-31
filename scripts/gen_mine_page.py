#!/usr/bin/env python3
"""Generate docs/index.html (front-page devnet browser miner) and docs/mine/index.html (redirect), plus docs/app.css."""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import build_site as b

MINE_CSS = """
/* Mining stage & card */
.stage{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:28px 20px 40px}
.card{width:460px;max-width:100%;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:18px 16px 16px}
.card-head{display:flex;align-items:center;justify-content:space-between;padding:2px 6px 14px}
.card-head h1{margin:0;font-size:20px;font-weight:650;letter-spacing:-.015em;color:var(--fg)}
.icon-btn{width:36px;height:36px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--fg);display:grid;place-items:center;transition:background .12s,border-color .12s}
.icon-btn:hover{background:var(--panel);border-color:#b8c3d4}
.panel{background:var(--panel);border:1px solid var(--panel-line);border-radius:14px;padding:16px 18px 14px}
.panel + .panel{margin-top:8px}
.panel-row{display:flex;justify-content:space-between;align-items:center;gap:12px}
.label{font-size:14px;font-weight:550;color:var(--soft)}
.state{font-size:13px;font-weight:550;color:var(--soft);display:inline-flex;align-items:center;gap:6px;text-align:right}
#status-badge::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;border:2px solid var(--soft);flex:none}
#status-badge[data-state="mining"]{color:var(--accent);font-weight:650}
#status-badge[data-state="mining"]::before{background:var(--accent);border-color:var(--accent)}
#status-badge[data-state="approve"],#status-badge[data-state="submit"]{color:var(--warn-fg);font-weight:650}
#status-badge[data-state="approve"]::before,#status-badge[data-state="submit"]::before{border-color:var(--warn-border);background:var(--warn-bg)}
#status-badge[data-state="error"]{color:var(--danger-fg);font-weight:650}
#status-badge[data-state="error"]::before{background:var(--danger-border);border-color:var(--danger-border)}
#status-badge[data-state="paused"]{color:var(--warn-fg);font-weight:650}
#status-badge[data-state="paused"]::before{border-color:var(--warn-border)}
.big{font-size:40px;font-weight:600;letter-spacing:-.03em;margin-top:6px;line-height:1.1;font-variant-numeric:tabular-nums;color:var(--fg)}
.unit{font-size:18px;font-weight:550;color:var(--soft);letter-spacing:0}
.sub-row{display:flex;justify-content:space-between;align-items:center;margin-top:12px;padding-top:10px;border-top:1px solid var(--panel-line);font-size:14px;color:var(--soft)}
.sub-row span:last-child{color:var(--fg);font-weight:600;font-variant-numeric:tabular-nums}

/* Primary action slot (only one button visible at a time) */
.primary-slot{margin-top:12px}
.connect-lg{width:100%;height:54px;border:0;border-radius:14px;background:var(--btn);color:var(--btn-fg);font-size:17px;font-weight:700;display:flex;align-items:center;justify-content:center;gap:10px;transition:background .12s}
.connect-lg:hover:not(:disabled){background:var(--btn-hover)}
.connect-lg:disabled{opacity:.48;cursor:not-allowed}
.connect-lg[hidden]{display:none}
.connect-lg svg{width:22px;height:22px}
.connect-lg.is-stop{background:#0b1220;color:#ffffff}
.connect-lg.is-stop:hover:not(:disabled){background:#1f2937}
#wallet-disconnected[hidden]{display:none}

/* Card notes & alerts (always visible inside card when active) */
.card-note{margin:10px 4px 0;font-size:12.5px;line-height:1.45;color:var(--soft);text-align:center}
.alert-box{margin:10px 0 0;padding:10px 12px;border-radius:10px;font-size:13px;line-height:1.45;border:1px solid var(--line);border-left-width:4px}
.alert-box[hidden]{display:none}
.alert-warn{background:var(--warn-bg);border-color:var(--warn-border);color:var(--warn-fg)}
.alert-err{background:var(--danger-bg);border-color:var(--danger-border);color:var(--danger-fg)}
.alert-info{background:var(--ok-bg);border-color:var(--ok-border);color:var(--ok-fg)}
.alert-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.link-btn{background:var(--card);border:1px solid currentColor;color:inherit;border-radius:8px;padding:5px 10px;font-size:12.5px;font-weight:650}
.link-btn:hover{background:var(--panel)}
.reason-text{margin:8px 4px 0;font-size:13px;line-height:1.4;color:var(--soft);text-align:center}
.reason-text[hidden]{display:none}

/* Toggles & expandable drawers below card */
.toggles{display:flex;gap:8px;margin-top:16px}
.pill{height:34px;padding:0 14px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--fg);font-size:13.5px;font-weight:600;transition:background .12s,border-color .12s}
.pill:hover{background:var(--panel)}
.pill::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;border:1.5px solid currentColor;margin-right:8px;vertical-align:1px}
.pill[aria-pressed="true"]{background:var(--active);border-color:var(--sm-border);color:var(--sm-fg)}
.pill[aria-pressed="true"]::before{background:var(--accent);border-color:var(--accent)}

.drawer{width:460px;max-width:100%;margin-top:10px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.drawer[hidden]{display:none}
.drawer-title{margin:0 0 10px;font-size:13px;font-weight:650;letter-spacing:.03em;text-transform:uppercase;color:var(--soft)}
.log{list-style:none;margin:0;padding:10px 12px;background:var(--panel);border:1px solid var(--panel-line);border-radius:10px;max-height:220px;overflow-y:auto;font:500 12.5px/1.55 "JetBrains Mono",ui-monospace,monospace;color:var(--fg)}
.log li{padding:3px 0;border-bottom:1px solid var(--panel-line);word-break:break-word}
.log li:last-child{border-bottom:0}
.log-tag{color:var(--sm-fg);font-weight:650}
.log a{color:var(--accent);text-decoration:underline;font-weight:600}
.stats-list{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.stat-cell{background:var(--panel);border:1px solid var(--panel-line);border-radius:10px;padding:10px 12px}
.stat-k{font-size:12px;font-weight:550;color:var(--soft)}
.stat-v{margin-top:3px;font:650 15px/1.3 "JetBrains Mono",ui-monospace,monospace;color:var(--fg);font-variant-numeric:tabular-nums;word-break:break-word}
.wallet-detail{margin-top:10px;padding-top:10px;border-top:1px solid var(--line);font-size:13px;color:var(--soft)}
.wallet-detail[hidden]{display:none}
.wallet-detail-row{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px}
.wallet-state{display:inline-block;padding:2px 8px;border-radius:999px;background:var(--active);border:1px solid var(--sm-border);color:var(--sm-fg);font:650 11.5px/1.4 "JetBrains Mono",ui-monospace,monospace}
.addr{display:block;font:600 12.5px/1.45 "JetBrains Mono",ui-monospace,monospace;color:var(--fg);word-break:break-all;background:var(--panel);border:1px solid var(--panel-line);border-radius:8px;padding:6px 8px;margin:4px 0 8px}

/* Bottom two tiles */
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:8px;width:460px;max-width:100%;margin-top:12px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 16px;display:flex;flex-direction:column;gap:4px}
.tile-v{font-size:22px;font-weight:650;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--fg)}
.tile .unit{font-size:14px}

/* Settings modal */
.settings-backdrop{position:fixed;inset:0;background:rgba(11,18,32,.48);display:flex;align-items:center;justify-content:center;padding:16px;z-index:75}
.settings-backdrop[hidden]{display:none}
.settings-dialog{width:100%;max-width:480px;max-height:calc(100vh - 32px);overflow-y:auto;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px;box-shadow:0 20px 50px rgba(11,18,32,.2);color:var(--fg)}
.settings-dialog:focus{outline:none}
.settings-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px}
.settings-title{margin:0;font-size:18px;font-weight:650;letter-spacing:-.015em}
.settings-sec{padding:14px 0;border-top:1px solid var(--line)}
.settings-sec:first-of-type{border-top:0;padding-top:0}
.settings-sec h3{margin:0 0 8px;font-size:14px;font-weight:650;color:var(--fg)}
.help{margin:0 0 10px;font-size:13px;line-height:1.45;color:var(--soft)}
.field{display:flex;flex-direction:column;gap:6px;margin:0 0 10px}
.field label{font-size:12.5px;font-weight:600;color:var(--soft)}
.field input[type=text],.field input[type=url]{font:500 13.5px/1.4 "JetBrains Mono",ui-monospace,monospace;padding:9px 12px;border-radius:10px;border:1px solid var(--line);background:var(--panel);color:var(--fg);width:100%}
.field input:focus{border-color:var(--accent);background:var(--card);outline:none}
.slider-row{display:flex;align-items:center;gap:12px}
.slider-row input[type=range]{flex:1;accent-color:var(--accent)}
.slider-val{font:650 13.5px/1 "JetBrains Mono",ui-monospace,monospace;color:var(--fg);min-width:78px;text-align:right}
.btn-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.btn-sec{height:36px;padding:0 13px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);font-size:13.5px;font-weight:600}
.btn-sec:hover:not(:disabled){background:var(--panel);border-color:#b8c3d4}
.btn-sec:disabled{opacity:.45;cursor:not-allowed}
.btn-sec.primary{background:var(--btn);border-color:var(--btn);color:var(--btn-fg)}
.btn-sec.primary:hover:not(:disabled){background:var(--btn-hover)}
.btn-sec.danger{border-color:var(--danger-border);color:var(--danger-fg);background:var(--danger-bg)}
.confirm-box{margin-top:10px;padding:12px;border:2px solid var(--accent);background:var(--ok-bg);border-radius:12px}
.confirm-box[hidden]{display:none}
.temp-wallet{border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--panel)}
.temp-wallet summary{cursor:pointer;font-size:13.5px;font-weight:650;color:var(--fg)}
.temp-inner{margin-top:12px;display:flex;flex-direction:column;gap:14px}
.temp-sub{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px}
.temp-sub h4{margin:0 0 8px;font-size:13.5px;font-weight:650;color:var(--fg)}
.mini-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0}

@media (max-width:760px){
  .stage{justify-content:flex-start;padding:18px 14px 96px}
  .card{width:100%;border-radius:18px;padding:14px 12px 12px}
  .big{font-size:36px}
  .tiles,.drawer{width:100%}
  .stats-list,.mini-grid{grid-template-columns:1fr}
}
"""

SVG_GEAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>'
SVG_WALLET = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H18v3"/><path d="M3 7.5V17a2 2 0 0 0 2 2h15V8H5.5"/><circle cx="16.5" cy="13.5" r="1.2"/></svg>'

MAIN_HTML = f"""<main class="stage" id="main">
      <section class="card" id="step-wallet" aria-labelledby="mine-title">
        <div class="card-head">
          <h1 id="mine-title">Mine</h1>
          <button class="icon-btn" id="btn-settings" type="button" aria-label="Settings" aria-expanded="false" aria-controls="settings-dialog">{SVG_GEAR}</button>
        </div>

        <div class="panel">
          <div class="panel-row">
            <span class="label">Hash rate</span>
            <span class="state" id="status-badge" data-state="idle">Not mining</span>
          </div>
          <div class="big" id="hash-rate"><span id="hash-rate-num">0</span> <span class="unit" id="hash-rate-unit">H/s</span></div>
        </div>

        <div class="panel">
          <div class="panel-row">
            <span class="label">Your $SUMO</span>
            <span class="state" id="wallet-summary">No wallet connected</span>
          </div>
          <div class="big" id="wallet-sumo">—</div>
          <div class="sub-row"><span>Block reward</span><span id="block-reward">—</span></div>
        </div>

        <div class="primary-slot">
          <div id="wallet-disconnected">
            <button class="connect-lg" id="btn-connect-main" type="button">{SVG_WALLET}<span>Connect</span></button>
          </div>
          <button class="connect-lg" id="btn-start" type="button" hidden disabled>Start mining</button>
          <button class="connect-lg is-stop" id="btn-stop" type="button" hidden disabled>Stop mining</button>
        </div>

        <p class="card-note" id="mode-note" role="note">Your wallet asks you to approve each block you win.</p>
        <p class="card-note first-win" id="first-win-note" role="note" hidden></p>
        <p class="approval-result" id="approval-result" role="status" aria-live="polite" hidden></p>
        <p class="reason-text" id="start-reason" hidden></p>

        <div class="alert-box alert-warn" id="approval-notice" role="status" aria-live="polite" hidden>
          <strong>[WAITING FOR WALLET]</strong> Block found — approve the transaction in your wallet. Press Stop mining to cancel.
        </div>

        <div class="alert-box alert-warn" id="wallet-low" role="status" hidden>
          <strong>[LOW DEVNET SOL]</strong> Not enough devnet SOL in your wallet to pay fees.
          <div class="alert-actions">
            <button type="button" class="link-btn" id="btn-wallet-faucet">Open Devnet Faucet</button>
            <button type="button" class="link-btn" id="btn-wallet-refresh">Refresh balances</button>
          </div>
        </div>

        <div class="alert-box alert-warn" id="bg-notice" role="status" hidden>
          <strong>[BACKGROUND TAB]</strong> Mining slowed while this tab was in the background. Keep it open for full speed.
        </div>

        <div class="alert-box alert-err" id="wallet-error" role="alert" style="display:none"></div>
      </section>

      <div class="toggles">
        <button class="pill" id="btn-toggle-activity" type="button" aria-pressed="false" aria-controls="panel-activity">Show activity</button>
        <button class="pill" id="btn-toggle-stats" type="button" aria-pressed="false" aria-controls="panel-stats">Show stats</button>
      </div>

      <section class="drawer" id="panel-activity" aria-label="Activity log" hidden>
        <h2 class="drawer-title">Activity</h2>
        <ul id="activity" class="log" aria-live="polite"></ul>
      </section>

      <section class="drawer" id="panel-stats" aria-label="Mining stats" hidden>
        <h2 class="drawer-title">Stats</h2>
        <div class="stats-list">
          <div class="stat-cell"><div class="stat-k">Guesses (this session)</div><div class="stat-v" id="guess-num">0</div></div>
          <div class="stat-cell"><div class="stat-k">Minted / max supply</div><div class="stat-v" id="supply">—</div></div>
        </div>
        <div id="wallet-connected" class="wallet-detail" hidden>
          <div class="wallet-detail-row">
            <span><span class="wallet-state" id="wallet-state" data-state="connected">[CONNECTED]</span> <strong id="wallet-name"></strong></span>
            <span id="wallet-sol">—</span>
          </div>
          <div>Connected address</div>
          <code id="wallet-addr" class="addr"></code>
          <div>Rewards go to</div>
          <code id="wallet-reward" class="addr"></code>
          <div class="btn-row">
            <button type="button" class="btn-sec" id="btn-wallet-disconnect">Disconnect wallet</button>
          </div>
        </div>
      </section>

      <div class="tiles">
        <div class="tile"><span class="label">Devnet block</span><span class="tile-v" id="block-num">—</span></div>
        <div class="tile"><span class="label">Difficulty</span><span class="tile-v" id="difficulty">—</span></div>
      </div>

      <section class="feed" id="recent-blocks" aria-labelledby="recent-blocks-title">
        <h2 class="feed-title" id="recent-blocks-title">Recent blocks</h2>
        <p class="feed-status" id="feed-status" role="status">Loading recent blocks…</p>
        <ol class="feed-list" id="feed-list"></ol>
        <p class="feed-note" id="feed-note">Read from Solana devnet. Refreshes about every 45 seconds.</p>
      </section>

      <section class="feed" id="your-blocks" aria-labelledby="your-blocks-title" hidden>
        <h2 class="feed-title" id="your-blocks-title">Your blocks</h2>
        <p class="feed-summary" id="your-blocks-summary"></p>
        <p class="feed-status" id="your-blocks-status" role="status"></p>
        <ol class="feed-list" id="your-blocks-list"></ol>
        <p class="feed-note" id="your-blocks-note"></p>
      </section>

      <p class="notice mobile-notice" role="note"><strong>Devnet</strong> Test $SUMO has no monetary value.</p>
      <p class="mobile-credit">Author: lebongo420 · Coin logo by Pixy</p>
    </main>"""

SETTINGS_MODAL = """<div class="settings-backdrop" id="settings-backdrop" hidden>
  <div class="settings-dialog" id="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabindex="-1">
    <div class="settings-head">
      <h2 class="settings-title" id="settings-title">Settings</h2>
      <button type="button" class="wc-close" id="btn-settings-close">Close</button>
    </div>

    <div class="settings-sec">
      <h3>Mining power</h3>
      <p class="help">How many processor threads this tab uses while mining.</p>
      <div class="slider-row">
        <input id="thread-range" type="range" min="1" max="8" value="2" aria-label="Mining threads">
        <span class="slider-val" id="thread-label">2 threads</span>
      </div>
    </div>

    <div class="settings-sec">
      <h3>Speed test</h3>
      <p class="help">Run a 5-second local hash-rate check. Works with 0 SOL and sends nothing to devnet.</p>
      <div class="btn-row">
        <button type="button" class="btn-sec" id="btn-bench">Run 5-second speed test</button>
      </div>
      <p id="bench-result" class="help" style="margin-top:8px;margin-bottom:0"></p>
    </div>

    <div class="settings-sec" id="advanced">
      <h3>Network connection (devnet RPC)</h3>
      <p class="help">Optional custom Solana devnet RPC URL. Checked against devnet before saving.</p>
      <div class="field">
        <label for="rpc-input">Devnet RPC URL</label>
        <input id="rpc-input" type="url" autocomplete="off" spellcheck="false">
      </div>
      <div class="btn-row">
        <button type="button" class="btn-sec" id="btn-rpc-save">Save RPC</button>
      </div>
    </div>

    <div class="settings-sec">
      <details class="temp-wallet" id="temp-wallet">
        <summary>Temporary browser wallet (backup)</summary>
        <div class="temp-inner">
          <p class="help" style="margin:0">Only needed if you can't connect your own wallet. While a wallet is connected, this backup is ignored.</p>

          <div class="temp-sub" id="step-payout">
            <h4>1. Payout address</h4>
            <p class="help">Paste your wallet's <strong>PUBLIC</strong> address. Never paste a seed phrase, private key, or key file.</p>
            <div class="field">
              <label for="payout-input">Public wallet address</label>
              <input id="payout-input" type="text" autocomplete="off" spellcheck="false" placeholder="Your Solana public address">
            </div>
            <div id="payout-error" class="alert-box alert-err" style="display:none;margin:0 0 8px"></div>
            <div class="btn-row">
              <button type="button" class="btn-sec primary" id="btn-payout-check">Check address</button>
            </div>
            <div id="payout-confirm" class="confirm-box" hidden>
              <p class="help" style="margin:0 0 6px">Confirm this exact payout address:</p>
              <code id="payout-confirm-addr" class="addr"></code>
              <div class="btn-row">
                <button type="button" class="btn-sec primary" id="btn-payout-confirm">Yes, save payout</button>
                <button type="button" class="btn-sec" id="btn-payout-cancel">Cancel</button>
              </div>
            </div>
            <div id="payout-saved" hidden>
              <p class="help" style="margin:0 0 4px">Saved payout address:</p>
              <code id="payout-saved-addr" class="addr"></code>
              <div class="btn-row">
                <button type="button" class="btn-sec" id="btn-payout-change">Change payout address</button>
              </div>
            </div>
          </div>

          <div class="temp-sub" id="step-fee">
            <h4>2. Temporary fee wallet</h4>
            <p class="help">Pays tiny devnet fees only. Mined $SUMO goes straight to your payout address.</p>
            <code id="fee-addr" class="addr">Not created yet</code>
            <div class="mini-grid">
              <div class="stat-cell"><div class="stat-k">Fee wallet SOL</div><div class="stat-v" id="fee-sol">—</div></div>
              <div class="stat-cell"><div class="stat-k">Payout SUMO</div><div class="stat-v" id="payout-sumo">—</div></div>
            </div>
            <div class="btn-row">
              <button type="button" class="btn-sec" id="btn-copy-fee">Copy fee address</button>
              <button type="button" class="btn-sec" id="btn-faucet">Open Devnet Faucet</button>
              <button type="button" class="btn-sec" id="btn-refresh">Refresh balances</button>
              <button type="button" class="btn-sec" id="btn-sweep">Sweep SOL to payout</button>
              <button type="button" class="btn-sec danger" id="btn-forget">Forget wallet</button>
            </div>
          </div>
        </div>
      </details>
    </div>
  </div>
</div>
"""

MINE_SCRIPTS = """<script src="stats/sumo_config.js"></script>
<script src="mine/sha256.js"></script>
<script src="mine/solana.js"></script>
<script src="mine/blocks.js"></script>
<script src="mine/wallet-connect.js"></script>
<script src="mine/mine.js"></script>
"""

REDIRECT_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mine $SUMO · Sumo Frog</title>
<meta http-equiv="refresh" content="0; url=../">
<link rel="stylesheet" href="../app.css">
<script>location.replace("../" + location.search + location.hash);</script>
</head>
<body>
<main class="page-wrap">
  <div class="doc-card">
    <p>The Sumo Frog browser miner now lives on the front page.</p>
    <p><a class="dl-btn" href="../">Open Sumo Frog Miner</a></p>
  </div>
</main>
</body>
</html>
"""

b.write_app_css()
front_html = b.app_shell(
    "Mine $SUMO · Sumo Frog",
    "mine",
    MAIN_HTML,
    prefix="",
    stats_href="stats/",
    extra_head=f"<style>{MINE_CSS}</style>\n",
    extra_body=SETTINGS_MODAL,
    extra_scripts=MINE_SCRIPTS,
    include_wallet_page=False,
)
front_out = os.path.join(ROOT, "docs", "index.html")
open(front_out, "w", encoding="utf-8").write(front_html)
print("wrote", front_out, "bytes", len(front_html))

redir_out = os.path.join(ROOT, "docs", "mine", "index.html")
os.makedirs(os.path.dirname(redir_out), exist_ok=True)
open(redir_out, "w", encoding="utf-8").write(REDIRECT_HTML)
print("wrote", redir_out, "bytes", len(REDIRECT_HTML))
