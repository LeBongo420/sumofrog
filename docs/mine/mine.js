/* Sumo Frog — Devnet Browser Miner (main thread). Local static files only. */
(function () {
  "use strict";
  const WORKER_URL = (function () {
    try {
      const base = (document.currentScript && document.currentScript.src) || window.location.href;
      return new URL("worker.js", base).href;
    } catch (_) {
      return "mine/worker.js";
    }
  })();
  const S = (typeof SumoSolana !== "undefined") ? SumoSolana : null;
  if (!S) throw new Error("solana.js failed to load");

  const LS_PAYOUT = "sumo.mine.payout";
  const LS_FEE_SK = "sumo.mine.feeSecret";
  const LS_RPC = "sumo.mine.rpc";
  const DEFAULT_RPC = (typeof SUMO !== "undefined" && SUMO.devnet_rpc) ? SUMO.devnet_rpc : "https://api.devnet.solana.com";
  const FAUCET = "https://faucet.solana.com";
  const EXPLORER_TX = "https://explorer.solana.com/tx/";
  const MIN_FEE_SOL = 0.002; // enough for ATA rent + a few mine_to fees on first win
  const UNIT = 1e9;
  const FEE_FALLBACK = 5000;

  const $ = (id) => document.getElementById(id);
  const el = {
    payoutInput: $("payout-input"),
    payoutError: $("payout-error"),
    payoutConfirmBox: $("payout-confirm"),
    payoutConfirmAddr: $("payout-confirm-addr"),
    payoutSaved: $("payout-saved"),
    payoutSavedAddr: $("payout-saved-addr"),
    btnPayoutCheck: $("btn-payout-check"),
    btnPayoutConfirm: $("btn-payout-confirm"),
    btnPayoutChange: $("btn-payout-change"),
    btnPayoutCancel: $("btn-payout-cancel"),
    feeAddr: $("fee-addr"),
    feeSol: $("fee-sol"),
    payoutSumo: $("payout-sumo"),
    btnCopyFee: $("btn-copy-fee"),
    btnFaucet: $("btn-faucet"),
    btnRefresh: $("btn-refresh"),
    btnSweep: $("btn-sweep"),
    btnForget: $("btn-forget"),
    btnStart: $("btn-start"),
    btnStop: $("btn-stop"),
    threadRange: $("thread-range"),
    threadLabel: $("thread-label"),
    hashRate: $("hash-rate"),
    hashRateNum: $("hash-rate-num"),
    hashRateUnit: $("hash-rate-unit"),
    blockReward: $("block-reward"),
    walletSummary: $("wallet-summary"),
    btnSettings: $("btn-settings"),
    settingsBackdrop: $("settings-backdrop"),
    settingsDialog: $("settings-dialog"),
    btnSettingsClose: $("btn-settings-close"),
    btnToggleActivity: $("btn-toggle-activity"),
    btnToggleStats: $("btn-toggle-stats"),
    panelActivity: $("panel-activity"),
    panelStats: $("panel-stats"),
    tempWallet: $("temp-wallet"),
    guessNum: $("guess-num"),
    blockNum: $("block-num"),
    difficulty: $("difficulty"),
    supply: $("supply"),
    statusBadge: $("status-badge"),
    bgNotice: $("bg-notice"),
    approvalNotice: $("approval-notice"),
    activity: $("activity"),
    startReason: $("start-reason"),
    rpcInput: $("rpc-input"),
    btnRpcSave: $("btn-rpc-save"),
    btnBench: $("btn-bench"),
    benchResult: $("bench-result"),
    advanced: $("advanced"),
    walletError: $("wallet-error"),
    walletDisconnected: $("wallet-disconnected"),
    walletConnected: $("wallet-connected"),
    walletState: $("wallet-state"),
    walletName: $("wallet-name"),
    walletAddr: $("wallet-addr"),
    walletReward: $("wallet-reward"),
    walletSol: $("wallet-sol"),
    walletSumo: $("wallet-sumo"),
    walletLow: $("wallet-low"),
    btnWalletFaucet: $("btn-wallet-faucet"),
    btnWalletRefresh: $("btn-wallet-refresh"),
    btnWalletDisconnect: $("btn-wallet-disconnect"),
    modeNote: $("mode-note"),
    firstWinNote: $("first-win-note"),
    approvalResult: $("approval-result"),
    feedStatus: $("feed-status"),
    feedList: $("feed-list"),
    yourBlocks: $("your-blocks"),
    yourSummary: $("your-blocks-summary"),
    yourStatus: $("your-blocks-status"),
    yourList: $("your-blocks-list"),
    yourNote: $("your-blocks-note"),
  };

  let settings = {
    network: (typeof SUMO !== "undefined" && SUMO.network) || "devnet",
    program_id: (typeof SUMO !== "undefined" && SUMO.program_id) || "",
    config: (typeof SUMO !== "undefined" && SUMO.config) || "",
    mint: (typeof SUMO !== "undefined" && SUMO.mint) || "",
  };
  // Safe storage helpers: some private-mode or blocked-storage setups throw on access.
  let storageBroken = false;
  function storageGet(key) {
    try { return window.localStorage.getItem(key); } catch (_) { storageBroken = true; return null; }
  }
  function storageSet(key, value) {
    try { window.localStorage.setItem(key, value); return true; } catch (_) { storageBroken = true; return false; }
  }
  function storageRemove(key) {
    try { window.localStorage.removeItem(key); return true; } catch (_) { storageBroken = true; return false; }
  }

  const storedRpc = storageGet(LS_RPC);
  const storedRpcCheck = storedRpc ? S.validateRpcUrl(storedRpc) : null;
  let rpcUrl = (storedRpcCheck && storedRpcCheck.ok) ? storedRpcCheck.url : DEFAULT_RPC;
  let payout = storageGet(LS_PAYOUT) || "";
  let restoredPayoutDropped = false;
  if (payout) {
    // Re-validate a payout restored from storage; ignore and clear it if it is no longer valid.
    const restored = S.validatePayoutAddress(payout, settings, "");
    if (restored.ok) payout = restored.address;
    else { payout = ""; restoredPayoutDropped = true; storageRemove(LS_PAYOUT); }
  }
  let feeKp = null;
  let chain = null; // { challenge, target, blocksMined, ... }
  let workers = [];
  let mining = false;
  let totalHashes = 0;
  let sessionGuesses = 0n;
  let lastHashSample = { t: 0, h: 0 };
  let hashRate = 0;
  let pendingPayout = null;
  let pollTimer = null;
  let rateTimer = null;

  function log(kind, text, link) {
    const li = document.createElement("li");
    const ts = new Date();
    const time = ts.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const tag = document.createElement("span");
    tag.className = "log-tag";
    tag.textContent = "[" + time + "] " + kind;
    const body = document.createElement("span");
    body.className = "log-body";
    body.textContent = " " + text;
    li.appendChild(tag);
    li.appendChild(body);
    if (link) {
      const a = document.createElement("a");
      a.href = link;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = " view";
      li.appendChild(a);
    }
    el.activity.insertBefore(li, el.activity.firstChild);
    while (el.activity.children.length > 80) el.activity.removeChild(el.activity.lastChild);
  }

  function setStatus(code, label) {
    el.statusBadge.dataset.state = code;
    el.statusBadge.textContent = label;
  }

  function fmtSol(lamports) {
    return (Number(lamports) / UNIT).toFixed(6).replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
  }
  function fmtSumo(amount) {
    return (Number(amount) / UNIT).toFixed(4).replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
  }
  function fmtRate(r) {
    if (r >= 1e6) return (r / 1e6).toFixed(2) + " MH/s";
    if (r >= 1e3) return (r / 1e3).toFixed(2) + " kH/s";
    return Math.round(r) + " H/s";
  }
  function setHashRate(r) {
    let num, unit;
    if (r >= 1e6) { num = (r / 1e6).toFixed(2); unit = "MH/s"; }
    else if (r >= 1e3) { num = (r / 1e3).toFixed(2); unit = "kH/s"; }
    else { num = String(Math.round(r)); unit = "H/s"; }
    if (el.hashRateNum && el.hashRateUnit) {
      el.hashRateNum.textContent = num;
      el.hashRateUnit.textContent = unit;
    } else {
      el.hashRate.textContent = num + " " + unit;
    }
  }
  function setBigWithUnit(node, numStr, unitStr) {
    while (node.firstChild) node.removeChild(node.firstChild);
    node.appendChild(document.createTextNode(numStr + " "));
    const u = document.createElement("span");
    u.className = "unit";
    u.textContent = unitStr;
    node.appendChild(u);
  }
  function fmtReward(amount) {
    const v = Number(amount) / UNIT;
    return (Number.isInteger(v) ? String(v) : v.toFixed(4).replace(/\.?0+$/, "")) + " SUMO";
  }

  let feeStored = null; // stored value matching feeKp; null when the wallet exists only in memory
  let feeOps = Promise.resolve();
  let feeChangeCount = 0;
  let sessionTemp = false;

  function readFeeStorage() {
    try { return { ok: true, value: window.localStorage.getItem(LS_FEE_SK) }; }
    catch (_) { storageBroken = true; return { ok: false, value: null }; }
  }
  function feeMatchesStorage() {
    if (!feeKp) return false;
    const s = readFeeStorage();
    if (!s.ok) return feeStored === null;
    return s.value === feeStored;
  }
  async function feeFromHex(hex) {
    const sk = new Uint8Array(hex.match(/.{1,2}/g).map((b) => parseInt(b, 16)));
    return await S.keypairFromSecret(sk);
  }

  // Serialize changes to the temporary wallet in this tab and, where supported, across tabs.
  function withFeeLock(fn) {
    const run = feeOps.then(async () => {
      let locks = null;
      try { locks = navigator.locks || null; } catch (_) {}
      if (locks && typeof locks.request === "function") {
        return await locks.request("sumo.mine.fee-wallet", async () => await fn());
      }
      return await fn();
    });
    feeOps = run.catch(() => {});
    return run;
  }

  async function loadFeeWalletLocked(create = true) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const before = readFeeStorage();
      if (before.ok && before.value !== null) {
        let kp;
        try { kp = await feeFromHex(before.value); }
        catch (_) { throw new Error("The saved temporary fee wallet could not be read. It was not overwritten."); }
        const after = readFeeStorage();
        if (after.ok && after.value !== before.value) continue;
        feeKp = kp;
        feeStored = before.value;
        return feeKp;
      }
      if (!create) return null;
      const created = await S.generateKeypair();
      // Another tab may have saved a wallet while this key was being generated.
      const latest = readFeeStorage();
      if (latest.ok && latest.value !== null) continue;
      const hex = [...created.secretKey].map((b) => b.toString(16).padStart(2, "0")).join("");
      const saved = storageSet(LS_FEE_SK, hex);
      feeKp = created;
      feeStored = saved ? hex : null;
      log("FEE", "Created a new temporary fee wallet in this browser.");
      return feeKp;
    }
    throw new Error("The temporary fee wallet kept changing in another tab. Reload the page and try again.");
  }

  function showLoadedFee() {
    el.feeAddr.textContent = feeKp ? feeAddrStr() : "Not created yet";
    if (feeKp && payout) {
      const again = S.validatePayoutAddress(payout, settings, feeAddrStr());
      if (again.ok) payout = again.address;
      else { payout = ""; restoredPayoutDropped = true; storageRemove(LS_PAYOUT); }
      if (pendingPayout && pendingPayout === feeAddrStr()) {
        pendingPayout = null;
        el.payoutConfirmBox.hidden = true;
      }
    }
    showPayoutUI();
  }

  function clearFeeBalance() {
    delete el.feeSol.dataset.lamports;
    el.feeSol.textContent = "—";
  }

  // Drop the old in-memory wallet as soon as storage shows a different value.
  function dropChangedFeeWallet() {
    if (!feeKp || feeMatchesStorage()) return false;
    feeChangeCount++;
    const tempRunning = (sessionActive && sessionTemp) || (winLock && winLock.mode === "temp");
    const walletRunning = (sessionActive && !sessionTemp) || (winLock && winLock.mode === "wallet");
    if (tempRunning && !walletRunning) {
      const sent = !!(winLock && winLock.sent);
      stopSession("The temporary fee wallet changed in another tab." +
        (sent ? " A transaction was already sent; check its status in the activity log." : ""));
    }
    feeKp = null;
    feeStored = null;
    clearFeeBalance();
    el.feeAddr.textContent = "Not created yet";
    updateStartEnabled();
    return true;
  }

  function ensureFeeWallet() {
    if (feeKp && feeMatchesStorage()) return Promise.resolve(feeKp);
    const p = withFeeLock(async () => {
      if (feeKp && feeMatchesStorage()) return feeKp;
      dropChangedFeeWallet();
      await loadFeeWalletLocked();
      showLoadedFee();
      return feeKp;
    });
    feeReady = p.catch(() => {});
    return p;
  }

  // Adopt another tab's wallet without creating a new one.
  function syncFeeWallet() {
    dropChangedFeeWallet();
    const p = withFeeLock(async () => {
      dropChangedFeeWallet();
      if (feeKp) return;
      const s = readFeeStorage();
      if (!s.ok || s.value === null) {
        showLoadedFee();
        updateStartEnabled();
        return;
      }
      await loadFeeWalletLocked(false);
      dropChangedFeeWallet();
      showLoadedFee();
      updateStartEnabled();
      if (feeKp) log("FEE", "Loaded the temporary fee wallet saved by another tab.");
    });
    feeReady = p.catch(() => {});
    return p.then(() => { if (feeKp) return refreshBalances(); return null; });
  }

  function feeAddrStr() {
    return feeKp ? S.b58encode(feeKp.publicKey) : "";
  }

  function showPayoutUI() {
    if (payout) {
      el.payoutSaved.hidden = false;
      el.payoutSavedAddr.textContent = payout;
      el.payoutInput.parentElement.hidden = true;
      el.payoutConfirmBox.hidden = true;
    } else {
      el.payoutSaved.hidden = true;
      el.payoutInput.parentElement.hidden = false;
    }
  }

  function updateWalletSummary() {
    const mode = activeMode();
    if (mode === "wallet") {
      const name = String(conn.wallet.name || "Wallet");
      const solTxt = walletLamports !== null ? fmtSol(walletLamports) + " SOL" : "Checking SOL…";
      if (el.walletSummary) el.walletSummary.textContent = name + " · " + solTxt;
    } else if (mode === "temp") {
      const solTxt = el.feeSol.textContent && el.feeSol.textContent !== "—" ? el.feeSol.textContent : "Checking SOL…";
      if (el.walletSummary) el.walletSummary.textContent = "Temp wallet · " + solTxt;
      if (el.payoutSumo.textContent && el.payoutSumo.textContent !== "—") {
        const parts = el.payoutSumo.textContent.split(" ");
        if (parts.length === 2) setBigWithUnit(el.walletSumo, parts[0], parts[1]);
        else el.walletSumo.textContent = el.payoutSumo.textContent;
      } else {
        el.walletSumo.textContent = "—";
      }
    } else {
      if (el.walletSummary) el.walletSummary.textContent = "No wallet connected";
      el.walletSumo.textContent = "—";
    }
  }

  function updateStartEnabled() {
    let reason = "";
    const mode = activeMode();
    if (mode === "wallet") {
      if (walletLamports !== null && walletLamports < MIN_FEE_SOL * UNIT) {
        reason = "Connected wallet needs a little devnet SOL (open the faucet, then Refresh balances).";
      } else if (!chain) reason = "Loading chain state…";
    } else if (mode === "temp") {
      if (!feeKp) reason = "Fee wallet missing.";
      else if (chain && Number(el.feeSol.dataset.lamports || 0) < MIN_FEE_SOL * UNIT) {
        reason = "Fee wallet needs a little devnet SOL (open the faucet, then Refresh).";
      } else if (!chain) reason = "Loading chain state…";
    } else {
      reason = "Connect a wallet (or set up the temporary browser wallet in Settings).";
    }
    if (winLock && !sessionActive) reason = "Waiting for the previous win to finish. Start will be available again after that.";
    el.startReason.textContent = reason;
    // Keep the card clean when disconnected: the Connect button already tells the user what to do.
    el.startReason.hidden = !reason || (mode === "none" && !winLock);
    el.btnStart.disabled = !!reason || sessionActive || !!winLock;
    el.btnStop.disabled = !sessionActive;
    // Single primary button: Stop while running, Start when wallet/temp ready, Connect when disconnected.
    const connectBtn = document.getElementById("btn-connect-main");
    if (sessionActive) {
      el.walletDisconnected.hidden = true;
      if (connectBtn) connectBtn.hidden = true;
      el.btnStart.hidden = true;
      el.btnStop.hidden = false;
    } else if (mode === "wallet" || mode === "temp") {
      el.walletDisconnected.hidden = true;
      if (connectBtn) connectBtn.hidden = true;
      el.btnStart.hidden = false;
      el.btnStop.hidden = true;
    } else {
      el.walletDisconnected.hidden = false;
      if (connectBtn) connectBtn.hidden = false;
      el.btnStart.hidden = true;
      el.btnStop.hidden = true;
    }
    el.approvalNotice.hidden = !(winLock && !winLock.abandoned && sessionActive && winLock.awaitingApproval);
    el.threadRange.disabled = sessionActive;
    updateWalletSummary();
    showModeNote();
  }

  // Returns the fee wallet balance in lamports, or null if it could not be read.
  // The fee wallet balance is always refreshed, even when no payout address is saved yet.
  async function refreshBalances() {
    if (!feeKp) return null;
    const current = feeKp;
    let lamports = null;
    try {
      const feeInfo = await S.rpc(rpcUrl, "getBalance", [feeAddrStr(), { commitment: "confirmed" }]);
      if (feeKp !== current) return null;
      lamports = Number(feeInfo.value || 0);
      el.feeSol.textContent = fmtSol(lamports) + " SOL";
      el.feeSol.dataset.lamports = String(lamports);
    } catch (e) {
      if (feeKp !== current) return null;
      delete el.feeSol.dataset.lamports;
      el.feeSol.textContent = "—";
      log("ERROR", "Balance refresh failed: " + e.message);
      updateStartEnabled();
      return null;
    }
    if (!payout) {
      el.payoutSumo.textContent = "—";
      updateStartEnabled();
      return lamports;
    }
    try {
      const ata = S.associatedTokenAddress(payout, settings.mint);
      let sumo = 0;
      try {
        const bal = await S.rpc(rpcUrl, "getTokenAccountBalance", [ata.addressStr, { commitment: "confirmed" }]);
        sumo = Number(bal.value.amount);
      } catch (_) { sumo = 0; }
      el.payoutSumo.textContent = fmtSumo(sumo) + " SUMO";
      updateStartEnabled();
    } catch (e) {
      log("ERROR", "Balance refresh failed: " + e.message);
    }
    return lamports;
  }

  // RPC calls belonging to one win can be cancelled together while that win is still unsent.
  function winRpc(lock, url, method, params) {
    if (!lock) return S.rpc(url, method, params);
    return S.rpc(url, method, params, { signal: lock.controller.signal });
  }
  function isRpcTimeout(e) {
    return !!e && e.code === "RPC_TIMEOUT";
  }
  function cancelledWinError() {
    const e = new Error("Win cancelled.");
    e.code = "RPC_CANCELLED";
    return e;
  }
  function exitIfAbandoned(lock) {
    if (lock && lock.abandoned) throw cancelledWinError();
  }

  async function loadChain(lock) {
    const info = await winRpc(lock, lock ? lock.rpc : rpcUrl, "getAccountInfo", [settings.config, { encoding: "base64", commitment: "confirmed" }]);
    exitIfAbandoned(lock);
    if (!info.value) throw new Error("Config account not found on this RPC.");
    const raw = S.b64decode(info.value.data[0]);
    chain = S.decodeConfig(raw);
    el.blockNum.textContent = String(chain.blocksMined);
    setBigWithUnit(el.difficulty, chain.difficultyBits.toFixed(1), "bits");
    if (el.blockReward) el.blockReward.textContent = fmtReward(chain.nextReward);
    el.supply.textContent = fmtSumo(chain.totalMinted) + " / " + fmtSumo(chain.maxSupply);
    return chain;
  }

  let workerGeneration = 0;
  function stopWorkers() {
    // Stopping the threads does not release a win that is still pending: only that win can release its lock.
    workerGeneration++;
    sessionActive = false; // callers that keep mining (startWorkers) set it again straight after
    for (const w of workers) {
      try { w.postMessage({ type: "stop" }); w.terminate(); } catch (_) {}
    }
    workers = [];
    mining = false;
    if (rateTimer) { clearInterval(rateTimer); rateTimer = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function startWorkers(owner) {
    if (owner && owner.abandoned) return;
    // Only the in-flight win itself may continue its own run (after confirming or discarding that win).
    if (winLock && owner !== winLock) return;
    if (activeMode() === "temp" && feeKp && !feeMatchesStorage()) {
      syncFeeWallet().catch((e) => log("ERROR", e.message));
      return;
    }
    stopWorkers();
    const generation = workerGeneration;
    const n = Number(el.threadRange.value) || 1;
    const challenge = chain.challenge;
    sessionTemp = activeMode() !== "wallet";
    const grindPayout = activeMode() === "wallet" ? conn.address : payout;
    const payoutBytes = S.b58decode(grindPayout);
    const startGuess = BigInt("0x" + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("")) & ((1n << 62n) - 1n);
    totalHashes = 0;
    sessionGuesses = 0n;
    lastHashSample = { t: performance.now(), h: 0 };
    hashRate = 0;
    mining = true;
    sessionActive = true;
    runChallenge = chain.challenge;
    pausedForApproval = false;
    setStatus("mining", "Mining");
    log("MINE", (activeMode() === "wallet" ? "Connected-wallet mode. " : "Temporary browser wallet mode. ") + "Started with " + n + " thread" + (n === 1 ? "" : "s") + ". Block #" + chain.blocksMined + ", difficulty " + chain.difficultyBits.toFixed(1) + " bits.");

    for (let i = 0; i < n; i++) {
      const w = new Worker(WORKER_URL);
      w.onmessage = (ev) => { if (generation === workerGeneration) onWorkerMessage(ev); };
      w.onerror = (e) => log("ERROR", "Worker error: " + (e.message || "unknown"));
      w.postMessage({
        type: "start",
        challenge: challenge.buffer.slice(challenge.byteOffset, challenge.byteOffset + challenge.byteLength),
        payout: payoutBytes.buffer.slice(payoutBytes.byteOffset, payoutBytes.byteOffset + 32),
        target: chain.target.toString(),
        workerId: i,
        numWorkers: n,
        startGuess: startGuess.toString(),
      });
      workers.push(w);
    }
    rateTimer = setInterval(() => {
      el.hashRate.textContent = fmtRate(hashRate);
      el.guessNum.textContent = sessionGuesses.toLocaleString();
    }, 400);
    pollTimer = setInterval(async () => {
      try {
        const prev = chain.blocksMined;
        await loadChain();
        if (generation !== workerGeneration || !sessionActive) return;
        if (chain.blocksMined !== prev) {
          if (pausedForApproval || winLock) {
            log("CHAIN", "New block on-chain (#" + chain.blocksMined + ") while waiting for the wallet approval.");
            return;
          }
          log("CHAIN", "New block on-chain (#" + chain.blocksMined + "). Restarting grind.");
          startWorkers();
        }
      } catch (e) {
        log("ERROR", "Chain poll: " + e.message);
      }
    }, 8000);
    updateStartEnabled();
  }

  function onWorkerMessage(ev) {
    const msg = ev.data || {};
    if (msg.type === "progress") {
      totalHashes += msg.hashed | 0;
      sessionGuesses += BigInt(msg.hashed | 0);
      const now = performance.now();
      const dt = (now - lastHashSample.t) / 1000;
      if (dt >= 0.5) {
        hashRate = (totalHashes - lastHashSample.h) / dt;
        lastHashSample = { t: now, h: totalHashes };
      }
    } else if (msg.type === "found") {
      // Single-flight: at easy difficulty several threads can report a win at almost the same moment.
      // Only the first one is handled; later "found" messages are ignored until it is finished.
      if (!sessionActive || winLock) return;
      const mode = activeMode();
      if (mode === "none") return;
      const myLock = { id: ++winSerial, seq: runSeq, mode, conn: mode === "wallet" ? conn : null,
        controller: new AbortController(), sent: false, abandoned: false, awaitingApproval: false, askedWallet: false };
      if (myLock.conn) myLock.address = conn.address;
      else { myLock.payout = payout; myLock.feeKp = feeKp; }
      myLock.rpc = rpcUrl;
      winLock = myLock;
      pauseWorkers(); // stop every thread straight away, before any network or wallet step
      const release = () => {
        if (winLock !== myLock) return;
        if (myLock.mode === "temp" && runSeq === myLock.seq && sessionActive) {
          stopWorkers();
          runSeq++;
        }
        winLock = null;
        updateStartEnabled();
      };
      const guess = BigInt(msg.guess);
      log("WIN", "Winning guess #" + guess.toString() + " found — submitting…");
      setStatus("submit", "Submitting block…");
      if (mode === "wallet") {
        submitWinWithWallet(guess, myLock).catch((e) => {
          if (myLock.abandoned) return;
          log("ERROR", "Submit failed: " + ((e && e.message) || e));
        }).finally(release);
        return;
      }
      // Temporary-wallet mode: stop the threads, but keep the session active so Stop can cancel the pending win.
      stopWorkers();
      sessionActive = true;
      updateStartEnabled();
      submitWin(guess, myLock).catch((e) => {
        if (myLock.abandoned) return;
        log("ERROR", "Submit failed: " + ((e && e.message) || e));
        if (runSeq === myLock.seq) setStatus("error", "Error");
        updateStartEnabled();
      }).finally(release);
    }
  }

  function winStillCurrent(lock) {
    if (!lock || lock.abandoned || winLock !== lock) return false;
    if (lock.seq !== runSeq || !sessionActive || rpcUrl !== lock.rpc) return false;
    if (lock.mode === "wallet") {
      return !!conn && conn === lock.conn && conn.address === lock.address
        && walletSupportsDevnet(conn.wallet) && walletSupportsConnectAndSign(conn.wallet)
        && !!pickDevnetAccount([conn.account], null);
    }
    return !conn && activeMode() === "temp" && payout === lock.payout && feeKp === lock.feeKp && feeMatchesStorage();
  }

  function abortWin(lock) {
    if (lock && lock.abandoned) return; // already reported and released when the user stopped or disconnected
    log("MINE", "Win not sent: mining stopped or the wallet, payout address or RPC changed.");
    if (lock && winLock === lock && lock.seq === runSeq) {
      if (lock.mode === "wallet" && sessionActive) stopSession("");
      else setStatus("idle", "Not mining");
    }
  }

  async function blockhashExpired(hashInfo, url, lock) {
    const last = hashInfo && hashInfo.lastValidBlockHeight;
    if (!Number.isSafeInteger(last)) return true;
    const height = await winRpc(lock, url, "getBlockHeight", [{ commitment: "confirmed" }]);
    exitIfAbandoned(lock);
    if (!Number.isSafeInteger(height)) throw new Error("Could not read the current devnet block height. Nothing was sent.");
    if (height > last) return true;
    const valid = await winRpc(lock, url, "isBlockhashValid", [hashInfo.blockhash, { commitment: "confirmed" }]);
    if (!valid || typeof valid.value !== "boolean") throw new Error("Could not check the transaction's blockhash. Nothing was sent.");
    return !valid.value;
  }

  function solutionStale(challenge, address, guess) {
    if (!chain || S.b58encode(chain.challenge) !== S.b58encode(challenge)) return true;
    const digest = powHash(chain.challenge, S.b58decode(address), guess);
    return workValue(digest) > chain.target;
  }

  async function submitWin(guess, lock) {
    const stale = () => !winStillCurrent(lock);
    let sent = false;
    try {
      if (!(await requireDevnet("Submitting a win", lock))) {
        if (stale()) { abortWin(lock); return; }
        throw new Error("Win not submitted: the RPC is not confirmed to be Solana devnet.");
      }
      if (stale()) { abortWin(lock); return; }
      await loadChain(lock);
      if (stale()) { abortWin(lock); return; }
      const payoutAddr = lock.payout;
      const payoutBytes = S.b58decode(payoutAddr);
      const api = (typeof powHash !== "undefined") ? { powHash, workValue } : null;
      if (!api) throw new Error("sha256 helpers missing");
      const minedChallenge = chain.challenge.slice();
      const digest = api.powHash(minedChallenge, payoutBytes, guess);
      if (api.workValue(digest) > chain.target) throw new Error("Guess no longer valid (stale challenge or target).");

      const ata = S.associatedTokenAddress(payoutAddr, settings.mint);
      await noteFirstWinIfNeeded(payoutAddr, lock);
      exitIfAbandoned(lock);
      const bh = await winRpc(lock, lock.rpc, "getLatestBlockhash", [{ commitment: "confirmed" }]);
      exitIfAbandoned(lock);
      const built = await S.buildMineToTx({
        programId: settings.program_id,
        feePayer: lock.feeKp.publicKey,
        feeSecret: lock.feeKp.secretKey,
        payout: payoutAddr,
        config: settings.config,
        mint: settings.mint,
        payoutAta: ata.addressStr,
        challenge: minedChallenge,
        guess,
        recentBlockhash: bh.value.blockhash,
      });
      if (stale()) { abortWin(lock); return; }

      // Prefer simulate first to catch errors without spending (still ok to send on success)
      try {
        const sim = await winRpc(lock, lock.rpc, "simulateTransaction", [
          built.base64,
          { encoding: "base64", commitment: "confirmed", sigVerify: true },
        ]);
        if (sim.value && sim.value.err) {
          throw new Error("Simulation failed: " + JSON.stringify(sim.value.err));
        }
      } catch (e) {
        if (stale()) { abortWin(lock); return; }
        if (isRpcTimeout(e)) throw e;
        // If simulate itself 429s, still attempt send
        if (!/Simulation failed/.test(e.message)) log("WARN", "simulate: " + e.message);
        else throw e;
      }
      if (stale()) { abortWin(lock); return; }
      await loadChain(lock);
      exitIfAbandoned(lock);
      const expired = await blockhashExpired(bh.value, lock.rpc, lock);
      if (!(await requireDevnet("Submitting a win", lock))) {
        if (stale()) { abortWin(lock); return; }
        throw new Error("Win not submitted: the RPC is not confirmed to be Solana devnet.");
      }
      // Last check before sending: nothing is awaited between this and sendTransaction.
      if (stale()) { abortWin(lock); return; }
      if (expired || solutionStale(minedChallenge, payoutAddr, guess)) {
        log("MINE", expired
          ? "Guess #" + guess.toString() + " was not sent: its transaction expired. Press Start to mine again."
          : "Guess #" + guess.toString() + " was not sent: the block changed. Press Start to mine again.");
        setStatus("idle", "Not mining");
        return;
      }
      sent = true;
      lock.sent = true;
      const sig = await winRpc(lock, lock.rpc, "sendTransaction", [
        built.base64,
        { encoding: "base64", preflightCommitment: "confirmed" },
      ]);
      log("TX", "Submitted " + sig.slice(0, 8) + "…", EXPLORER_TX + sig + "?cluster=devnet");

      const outcome = await waitForConfirmation(sig, lock);
      if (outcome === "confirmed") {
          lock.confirmed = true;
          log("OK", "Block confirmed! Rewards go to your payout address.");
          setStatus("idle", "Not mining");
          await loadChain(lock);
          await refreshBalances();
          updateStartEnabled();
          return;
      }
      throw new Error("Not confirmed in 60s: " + sig);
    } catch (e) {
      if (lock.abandoned) return;
      if (!sent && stale()) { abortWin(lock); return; }
      if (isRpcTimeout(e)) throw new Error(timeoutMessage(sent, lock.confirmed));
      throw e;
    }
  }

  function timeoutMessage(sent, confirmed) {
    if (confirmed) return "Block confirmed, but Devnet took too long to refresh the balances. Mining stopped; refresh balances or press Start to mine again.";
    return sent
      ? "Devnet took too long to respond. The transaction may have been sent, so mining stopped. Check your wallet or the explorer before starting again."
      : "Devnet took too long to respond. Nothing was sent. Mining stopped; press Start to try again.";
  }

  // Poll a signature for up to 60s. Returns "confirmed", or throws on an on-chain error.
  // Returns "timeout" if it never confirms.
  async function waitForConfirmation(sig, lock) {
    const began = Date.now();
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const st = await winRpc(lock, lock ? lock.rpc : rpcUrl, "getSignatureStatuses", [[sig]]);
      const v = st.value && st.value[0];
      if (v && (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized")) {
        if (v.err) throw new Error("On-chain error: " + JSON.stringify(v.err));
        return "confirmed";
      }
      if (lock && Date.now() - began >= 60000) return "timeout";
    }
    return "timeout";
  }

  // Refuse to mine, sweep or save an RPC unless it really is Solana devnet.
  async function requireDevnet(action, lock) {
    try {
      if (lock) await S.verifyDevnetRpc(rpcUrl, { signal: lock.controller.signal });
      else await S.verifyDevnetRpc(rpcUrl);
      exitIfAbandoned(lock);
      return true;
    } catch (e) {
      if (lock && lock.abandoned) throw cancelledWinError();
      if (lock && isRpcTimeout(e)) throw e;
      log("ERROR", action + " blocked: " + e.message);
      setStatus("error", "Error");
      return false;
    }
  }

  async function sweepSol() {
    if (!feeKp || !payout) return;
    const sweepKp = feeKp;
    const sweepChanged = () => feeKp !== sweepKp || !feeMatchesStorage();
    if (!(await requireDevnet("Sweep"))) return;
    if (!confirm("Send leftover test SOL from the fee wallet to your payout address?\n\n" + payout)) return;
    const bal = await S.rpc(rpcUrl, "getBalance", [feeAddrStr(), { commitment: "confirmed" }]);
    const lamports = bal.value || 0;
    const fee = FEE_FALLBACK;
    const amount = lamports - fee;
    if (amount <= 0) {
      alert("Nothing to sweep — fee wallet has less than the network fee.");
      return;
    }
    const bh = await S.rpc(rpcUrl, "getLatestBlockhash", [{ commitment: "confirmed" }]);
    if (sweepChanged()) throw new Error("Sweep not sent: the temporary fee wallet changed in another tab.");
    const built = await S.buildSweepTx({
      feePayer: feeKp.publicKey,
      feeSecret: feeKp.secretKey,
      dest: payout,
      lamports: amount,
      recentBlockhash: bh.value.blockhash,
    });
    if (sweepChanged()) {
      syncFeeWallet().catch((e) => log("ERROR", e.message));
      throw new Error("Sweep not sent: the temporary fee wallet changed in another tab.");
    }
    const sig = await S.rpc(rpcUrl, "sendTransaction", [
      built.base64,
      { encoding: "base64", preflightCommitment: "confirmed" },
    ]);
    const link = EXPLORER_TX + sig + "?cluster=devnet";
    log("SWEEP", "Submitted, waiting for confirmation… (" + fmtSol(amount) + " SOL → payout)", link);
    let outcome;
    try {
      outcome = await waitForConfirmation(sig);
    } catch (e) {
      log("ERROR", "Sweep failed on-chain: " + e.message, link);
      await refreshBalances();
      return;
    }
    if (outcome === "confirmed") log("SWEEP", "Confirmed " + fmtSol(amount) + " SOL → payout", link);
    else log("WARN", "Sweep not confirmed after 60s. Check the explorer link before trying again.", link);
    await refreshBalances();
  }

  async function forgetFeeWallet() {
    await feeReady;
    if (!feeKp && !storageGet(LS_FEE_SK)) {
      log("FEE", "No temporary fee wallet to forget.");
      return;
    }
    if (!feeKp) {
      try { await ensureFeeWallet(); }
      catch (e) {
        if (!storageGet(LS_FEE_SK)) throw e;
        // An unreadable saved wallet can still be forgotten, after warning the user.
      }
    }
    const forgetting = readFeeStorage();
    const forgettingKp = feeKp;
    // Do not forget a wallet that replaced the displayed one before its storage event arrived.
    if (feeKp && !feeMatchesStorage()) {
      await syncFeeWallet();
      alert("The temporary fee wallet changed in another tab. Nothing was forgotten. Check the current wallet and try again.");
      return;
    }
    let lamports = null;
    const shown = el.feeSol.dataset.lamports;
    if (shown !== undefined && shown !== "" && Number.isFinite(Number(shown))) lamports = Number(shown);
    if (lamports === null) lamports = await refreshBalances(); // unknown: try fetching it first
    if (lamports === null || lamports > 0) {
      const what = lamports === null
        ? "The fee wallet balance could not be checked, so it may still hold devnet SOL."
        : "Fee wallet still has " + fmtSol(lamports) + " SOL. Sweep it first?";
      if (!confirm(what + "\n\nPress OK to forget anyway. Any devnet SOL left in this address may be lost, because this page will no longer have its key.")) return;
    } else if (!confirm("Forget this temporary fee wallet?")) return;
    const forgotten = await withFeeLock(async () => {
      const now = readFeeStorage();
      if (feeKp !== forgettingKp || (forgetting.ok && now.ok && forgetting.value !== now.value)) return false;
      if (sessionActive) stopSession("Temporary fee wallet forgotten.");
      else stopWorkers();
      const removed = storageRemove(LS_FEE_SK);
      if (!removed && now.ok && now.value !== null) throw new Error("Could not forget the temporary fee wallet: browser storage is unavailable.");
      feeKp = null;
      feeStored = null;
      clearFeeBalance();
      el.feeAddr.textContent = "Not created yet";
      await loadFeeWalletLocked();
      showLoadedFee();
      return true;
    });
    if (!forgotten) {
      await syncFeeWallet();
      alert("The temporary fee wallet changed in another tab. Nothing was forgotten. Check the current wallet and try again.");
      return;
    }
    refreshBalances();
    log("FEE", "New temporary fee wallet created.");
  }


  // ======================================================================
  // Connected wallet mode (Wallet Standard, implemented by hand, no libraries).
  // The connected wallet is the fee payer and signs each winning mine_to transaction itself.
  // ======================================================================
  const DEVNET_CHAIN = "solana:devnet";
  let conn = null; // { wallet, account, address, off }
  let connecting = false;
  let silentConnecting = false;
  let connectSeq = 0;
  let feeReady = Promise.resolve();
  let sessionActive = false; // true from Start until Stop (covers the pause while a wallet approval is open)
  let pausedForApproval = false;
  let walletLamports = null;
  let runSeq = 0;
  let winLock = null; // the in-flight win and its run; only that win releases it (single-flight across both modes)
  let winSerial = 0;
  let runChallenge = null; // challenge the current workers are grinding // bumped whenever mining stops or restarts, so late approvals are ignored

  function activeMode() {
    if (conn) return "wallet";
    if (payout) return "temp";
    return "none";
  }

  function walletSupportsConnectAndSign(w) {
    const f = w && w.features;
    return !!(f && f["standard:connect"] && typeof f["standard:connect"].connect === "function"
      && f["solana:signTransaction"] && typeof f["solana:signTransaction"].signTransaction === "function");
  }
  function walletSupportsDevnet(w) {
    return !!(w && Array.isArray(w.chains) && w.chains.indexOf(DEVNET_CHAIN) !== -1);
  }

  const WUI = (typeof SumoWalletUI !== "undefined") ? SumoWalletUI : null;
  function detectedWallets() { return WUI ? WUI.detectedWallets() : []; }

  function renderWalletList() {
    if (WUI) WUI.setConnected(conn ? { name: conn.wallet.name, address: conn.address } : null);
  }

  function showWalletError(msg) {
    el.walletError.textContent = msg;
    el.walletError.style.display = msg ? "block" : "none";
  }

  function pickDevnetAccount(accounts, preferAddress) {
    const list = Array.from(accounts || []);
    const ok = list.filter((a) => a && typeof a.address === "string"
      && (!a.chains || Array.from(a.chains).indexOf(DEVNET_CHAIN) !== -1)
      && (!a.features || Array.from(a.features).indexOf("solana:signTransaction") !== -1));
    if (preferAddress) {
      const same = ok.find((a) => a.address === preferAddress);
      if (same) return same;
    }
    return ok[0] || null;
  }

  function shortAddr(a) {
    return a.length > 12 ? a.slice(0, 6) + "…" + a.slice(-6) : a;
  }

  // Returns { ok } or { cancelled } or { error } so the chooser can show the outcome.
  // silent: reconnect to the last used wallet on reload only if the wallet already trusts this page.
  async function connectWallet(w, opts) {
    const silent = !!(opts && opts.silent);
    // A manual choice can take over from a silent reconnect that hasn't answered.
    if (connecting && (silent || !silentConnecting)) return { error: "Already connecting." };
    const silentBlocked = () => !WUI || !WUI.canAutoReconnect(w) || !!conn || sessionActive || !!winLock || starting;
    if (silent && silentBlocked()) return { error: "silent reconnect not available" };
    if (!walletSupportsDevnet(w)) {
      const m = String(w.name || "This wallet") + " does not support Solana devnet.";
      if (!silent) showWalletError(m);
      return { error: m };
    }
    const attempt = ++connectSeq;
    connecting = true;
    silentConnecting = silent;
    if (!silent) showWalletError("");
    renderWalletList();
    try {
      const res = silent
        ? await w.features["standard:connect"].connect({ silent: true })
        : await w.features["standard:connect"].connect();
      if (attempt !== connectSeq) return { error: "Connection superseded." };
      if (silent) {
        // Wait until the temporary fee wallet is known, so payout validation includes it.
        await feeReady;
        if (attempt !== connectSeq || silentBlocked()) return { error: "silent reconnect not available" };
        if (!res || !res.accounts || !res.accounts.length) return { error: "silent reconnect not available" };
      }
      if (!walletSupportsDevnet(w)) throw new Error(String(w.name || "This wallet") + " no longer supports Solana devnet.");
      if (!walletSupportsConnectAndSign(w)) throw new Error(String(w.name || "This wallet") + " no longer supports signing Solana transactions.");
      const accounts = (res && res.accounts) || w.accounts || [];
      const account = pickDevnetAccount(accounts);
      if (account && account.publicKey && account.publicKey.length === 32 && S.b58encode(account.publicKey) !== S.b58encode(S.b58decode(account.address))) {
        throw new Error("The wallet's account details do not match its address.");
      }
      if (!account) throw new Error("The wallet did not share a Solana devnet account. Switch the wallet to devnet or testnet mode and try again.");
      const used = await useConnectedAccount(w, account, silent);
      if (!used) return { error: (!silent && el.walletError.textContent) || "This wallet can't be used here." };
      if (silent) log("WALLET", "Reconnected " + String(w.name || "wallet") + " (last used).");
      return { ok: true };
    } catch (e) {
      const m = (e && e.message) ? e.message : String(e);
      const cancelled = isUserRejection(e);
      if (!silent) showWalletError(cancelled ? "Connection cancelled in the wallet." : "Could not connect: " + m);
      return cancelled ? { cancelled: true } : { error: "Could not connect: " + m };
    } finally {
      if (attempt === connectSeq) {
        connecting = false;
        silentConnecting = false;
        renderWalletList();
      }
    }
  }

  // Validates the connected address with the same payout validator, then switches to connected-wallet mode.
  async function useConnectedAccount(w, account, silent) {
    const fee = feeAddrStr();
    const check = S.validatePayoutAddress(account.address, settings, fee);
    if (!check.ok) {
      if (!silent) showWalletError("This wallet's address can't receive $SUMO rewards: " + check.error);
      try {
        const d = w.features["standard:disconnect"];
        if (d && typeof d.disconnect === "function") {
          if (silent) Promise.resolve(d.disconnect()).catch(() => {});
          else await d.disconnect();
        }
      } catch (_) {}
      return false;
    }
    if (sessionActive) stopSession("Switched wallet account.");
    if (conn && conn.off) { try { conn.off(); } catch (_) {} }
    conn = { wallet: w, account, address: check.address, off: null, silent: !!silent };
    const events = w.features["standard:events"];
    if (events && typeof events.on === "function") {
      try {
        conn.off = events.on("change", (props) => { onWalletChange(w, props || {}); });
      } catch (_) { conn.off = null; }
    }
    if (WUI) WUI.rememberConnected(w, { silent: !!silent });
    log("WALLET", "Connected " + String(w.name || "wallet") + " (" + shortAddr(conn.address) + "). Rewards go to this address.");
    showWalletUI();
    refreshFirstWinNote().catch(() => {});
    renderYourBlocks();
    await refreshConnectedBalances();
    updateStartEnabled();
    return true;
  }

  function onWalletChange(w, props) {
    if (!conn || conn.wallet !== w) return;
    props = props || {};
    const hasChains = Object.prototype.hasOwnProperty.call(props, "chains");
    const hasFeatures = Object.prototype.hasOwnProperty.call(props, "features");
    const chains = hasChains ? props.chains : w.chains;
    const features = hasFeatures ? props.features : w.features;
    const signing = features && features["solana:signTransaction"];
    let lost = "";
    if (!Array.isArray(chains) || chains.indexOf(DEVNET_CHAIN) === -1) {
      lost = String(w.name || "The wallet") + " disconnected: it no longer supports Solana devnet.";
    } else if (!signing || typeof signing.signTransaction !== "function") {
      lost = String(w.name || "The wallet") + " disconnected: it no longer supports signing Solana transactions.";
    }
    if (lost) {
      clearConnection(lost);
      showWalletError(lost);
      return;
    }
    if (hasChains || hasFeatures) renderWalletList();
    if (!props.accounts) return;
    const next = pickDevnetAccount(props.accounts, null);
    if (!next) {
      clearConnection("The wallet disconnected or no longer shares a devnet account.");
      return;
    }
    if (next.address === conn.address) { conn.account = next; return; }
    const check = S.validatePayoutAddress(next.address, settings, feeAddrStr());
    if (!check.ok) {
      clearConnection("The wallet switched to an address that can't receive $SUMO rewards: " + check.error);
      return;
    }
    if (sessionActive) stopSession("Wallet account changed.");
    conn.account = next;
    conn.address = check.address;
    log("WALLET", "Wallet account changed to " + shortAddr(conn.address) + ". Rewards now go there. Press Start to mine again.");
    showWalletUI();
    refreshConnectedBalances().then(updateStartEnabled);
  }

  function clearConnection(reason) {
    if (!conn) return;
    if (conn.off) { try { conn.off(); } catch (_) {} }
    conn = null;
    walletLamports = null;
    if (sessionActive) stopSession("Wallet disconnected.");
    else if (winLock && winLock.mode === "wallet") abandonUnsentWin();
    if (reason) log("WALLET", reason);
    showWalletUI();
    refreshFirstWinNote().catch(() => {});
    renderYourBlocks();
    updateStartEnabled();
  }

  async function disconnectWallet() {
    if (!conn) return;
    if (WUI) WUI.markDisconnectedByUser(); // don't silently reconnect on the next reload
    const w = conn.wallet;
    const d = w.features["standard:disconnect"];
    // Disconnect this page immediately. The wallet itself may never answer a disconnect request.
    clearConnection("Disconnected " + String(w.name || "wallet") + ".");
    if (d && typeof d.disconnect === "function") {
      try { await d.disconnect(); } catch (e) { log("WARN", "Wallet disconnect: " + ((e && e.message) || e)); }
    }
  }

  function showWalletUI() {
    el.walletConnected.hidden = !conn;
    el.walletDisconnected.hidden = !!conn;
    if (conn) {
      el.walletName.textContent = String(conn.wallet.name || "wallet");
      el.walletAddr.textContent = conn.address;
      el.walletReward.textContent = conn.address;
      el.walletState.textContent = "[CONNECTED]";
      el.walletState.dataset.state = "connected";
    }
    renderWalletList();
    showModeNote();
  }

  function showModeNote() {
    const m = activeMode();
    if (m === "temp") el.modeNote.textContent = "Using temporary browser wallet (Settings). Rewards go to your saved payout address.";
    else el.modeNote.textContent = "Your wallet asks you to approve each block you win.";
  }

  async function refreshConnectedBalances() {
    if (!conn) return null;
    const addr = conn.address;
    try {
      const info = await S.rpc(rpcUrl, "getBalance", [addr, { commitment: "confirmed" }]);
      if (!conn || conn.address !== addr) return null;
      walletLamports = Number(info.value || 0);
      el.walletSol.textContent = fmtSol(walletLamports) + " SOL";
    } catch (e) {
      walletLamports = null;
      el.walletSol.textContent = "— (could not check)";
      log("ERROR", "Connected wallet balance check failed: " + e.message);
    }
    try {
      const ata = S.associatedTokenAddress(addr, settings.mint);
      let sumo = 0;
      try {
        const bal = await S.rpc(rpcUrl, "getTokenAccountBalance", [ata.addressStr, { commitment: "confirmed" }]);
        sumo = Number(bal.value.amount);
      } catch (_) { sumo = 0; }
      if (conn && conn.address === addr) setBigWithUnit(el.walletSumo, fmtSumo(sumo), "SUMO");
    } catch (_) {}
    const low = walletLamports !== null && walletLamports < MIN_FEE_SOL * UNIT;
    el.walletLow.hidden = !low;
    updateStartEnabled();
    return walletLamports;
  }

  function pauseWorkers() {
    for (const w of workers) { try { w.postMessage({ type: "pause" }); } catch (_) {} }
    pausedForApproval = true;
  }
  function resumeWorkers() {
    pausedForApproval = false;
    if (!sessionActive) return;
    for (const w of workers) { try { w.postMessage({ type: "resume" }); } catch (_) {} }
    setStatus("mining", "Mining");
  }

  // Only unsent wins can be abandoned. Once a send has begun, keep the lock until it finishes or times out.
  function abandonUnsentWin() {
    const lock = winLock;
    if (!lock || lock.sent) return;
    lock.abandoned = true;
    lock.awaitingApproval = false;
    winLock = null;
    lock.controller.abort();
    log("MINE", lock.askedWallet
      ? "Win not sent: the pending wallet approval was cancelled. Any late approval will be ignored, and you can close the old request in your wallet."
      : "Win not sent: the pending submission was cancelled.");
  }

  function stopSession(reason) {
    runSeq++;
    stopWorkers();
    sessionActive = false;
    pausedForApproval = false;
    abandonUnsentWin();
    setStatus("idle", "Not mining");
    if (reason) log("MINE", "Stopped. " + reason);
    updateStartEnabled();
  }

  function isUserRejection(e) {
    const m = String((e && (e.message || e.reason)) || e || "");
    const code = e && (e.code !== undefined ? e.code : null);
    return code === 4001 || /reject|denied|declin|cancel/i.test(m);
  }

  const Blocks = (typeof SumoBlocks !== "undefined") ? SumoBlocks : null;

  function showApprovalResult(text) {
    if (!el.approvalResult) return;
    el.approvalResult.hidden = !text;
    el.approvalResult.textContent = text || "";
  }

  function clearApprovalResult() {
    showApprovalResult("");
  }

  function looksStale(text) {
    return /stale|already been|already solved|BlockhashNotFound|blockhash not found|InvalidChallenge|challenge|BadSolution|invalid solution/i.test(String(text || ""));
  }

  // Connected-wallet win: pause, build unsigned mine_to with the wallet as fee payer, ask the wallet to sign,
  // check what came back, send through the verified devnet RPC, wait for confirmation, then carry on.
  async function submitWinWithWallet(guess, lock) {
    const seq = runSeq;
    const c = conn;
    let sent = false;
    if (!c) { resumeWorkers(); return; }
    const challengeChanged = () => !!(runChallenge && chain && S.b58encode(chain.challenge) !== S.b58encode(runChallenge));
    const carryOnFresh = (why) => {
      // Stale: the challenge moved on, so restart the grind on the new challenge.
      if (lock.abandoned || seq !== runSeq || !sessionActive) return;
      if (why) log("MINE", why + " Carrying on mining.");
      if (challengeChanged()) startWorkers(lock);
      else resumeWorkers();
    };
    pauseWorkers();
    setStatus("approve", "Waiting for wallet approval");
    const carryOn = (why) => {
      if (lock.abandoned || seq !== runSeq || !sessionActive) return;
      if (why) log("MINE", why + " Carrying on mining.");
      resumeWorkers();
    };
    try {
      if (!(await requireDevnet("Submitting a win", lock))) {
        if (!winStillCurrent(lock)) { abortWin(lock); return; }
        stopSession("The RPC is not confirmed to be Solana devnet.");
        return;
      }
      exitIfAbandoned(lock);
      const before = chain ? chain.challenge : null;
      await loadChain(lock);
      const payoutAddr = c.address;
      const payoutBytes = S.b58decode(payoutAddr);
      if (typeof powHash === "undefined") throw new Error("sha256 helpers missing");
      const digest = powHash(chain.challenge, payoutBytes, guess);
      if (workValue(digest) > chain.target) {
        carryOnFresh("Guess #" + guess.toString() + " is stale: someone else mined this block first.");
        return;
      }
      void before;
      const ata = S.associatedTokenAddress(payoutAddr, settings.mint);
      const bh = await winRpc(lock, lock.rpc, "getLatestBlockhash", [{ commitment: "confirmed" }]);
      exitIfAbandoned(lock);
      const minedChallenge = chain.challenge.slice();
      const unsigned = S.buildUnsignedMineToTx({
        programId: settings.program_id,
        feePayer: payoutAddr, // the connected wallet pays the fee and signs
        payout: payoutAddr,
        config: settings.config,
        mint: settings.mint,
        payoutAta: ata.addressStr,
        challenge: chain.challenge,
        guess,
        recentBlockhash: bh.value.blockhash,
      });
      if (unsigned.accountKeys[0] !== c.address) throw new Error("internal: fee payer mismatch");
      if (c.account.publicKey && c.account.publicKey.length === 32 && S.b58encode(c.account.publicKey) !== c.address) {
        throw new Error("The connected wallet's account details do not match. Nothing was sent.");
      }
      // Dry run without signature checks, so a stale win doesn't bother the wallet.
      try {
        const sim = await winRpc(lock, lock.rpc, "simulateTransaction", [
          unsigned.base64, { encoding: "base64", commitment: "confirmed", sigVerify: false },
        ]);
        if (sim.value && sim.value.err) {
          const txt = JSON.stringify(sim.value.err);
          // The guess passed the local check a moment ago, so a failed dry run means the chain moved on
          // (someone else mined first) or the program refused it. Don't bother the wallet; carry on.
          carryOnFresh("Guess #" + guess.toString() + " is stale or was rejected by the program (" + txt + ").");
          return;
        }
      } catch (e) {
        if (lock.abandoned) return;
        if (isRpcTimeout(e) || /Simulation failed/.test(e.message)) throw e;
        log("WARN", "simulate: " + e.message);
      }
      if (!winStillCurrent(lock)) { abortWin(lock); return; }
      clearApprovalResult();
      await noteFirstWinIfNeeded(c.address, lock);
      if (!winStillCurrent(lock)) { abortWin(lock); return; }
      log("WIN", "Approve guess #" + guess.toString() + " in " + String(c.wallet.name || "your wallet") + " to claim this block. Press Stop Mining to cancel.");
      let signed;
      lock.awaitingApproval = true;
      lock.askedWallet = true;
      updateStartEnabled();
      // This page cannot close a popup inside the wallet. If approval is cancelled, its late reply is ignored.
      let cancelledApproval;
      const approvalCancelled = new Promise((resolve) => {
        cancelledApproval = () => resolve({ cancelled: true });
        lock.controller.signal.addEventListener("abort", cancelledApproval, { once: true });
      });
      try {
        const approval = c.wallet.features["solana:signTransaction"].signTransaction({
          account: c.account,
          transaction: unsigned.bytes.slice(), // the wallet gets a copy; the original stays untouched for verification
          chain: DEVNET_CHAIN,
        });
        const out = await Promise.race([approval, approvalCancelled]);
        if (lock.abandoned) {
          // Promise.race attaches handlers to both promises, so a late rejection is also handled.
          return;
        }
        const first = Array.isArray(out) ? out[0] : out;
        signed = first && first.signedTransaction;
      } catch (e) {
        if (lock.abandoned) return;
        const kind = Blocks ? Blocks.classifyWalletApprovalError(e) : (isUserRejection(e) ? "rejected" : null);
        if (kind || isUserRejection(e)) {
          const msg = Blocks ? Blocks.approvalMessage(kind || "rejected")
            : "The wallet approval timed out (or was cancelled), so this block wasn't claimed. Nothing was sent. Still mining…";
          log("WALLET", msg);
          showApprovalResult(msg);
          if (!lock.abandoned && seq === runSeq && sessionActive) {
            if (challengeChanged()) startWorkers(lock);
            else resumeWorkers();
            setStatus("mining", msg);
          }
          return;
        }
        throw e;
      } finally {
        lock.controller.signal.removeEventListener("abort", cancelledApproval);
        lock.awaitingApproval = false;
        updateStartEnabled();
      }
      if (seq !== runSeq || !sessionActive) { log("MINE", "Approval came back after mining stopped. Nothing was sent."); return; }
      if (!signed) throw new Error("The wallet did not return a signed transaction.");
      if (signed instanceof ArrayBuffer) signed = new Uint8Array(signed);
      if (Array.isArray(signed)) signed = new Uint8Array(signed);
      let checked;
      try {
        checked = await S.checkWalletSignedTx(unsigned.bytes, signed, c.address);
      } catch (e) {
        checked = { ok: false, error: "Could not verify the transaction returned by the wallet." };
      }
      exitIfAbandoned(lock);
      if (!checked || !checked.ok) {
        const err = new Error((checked && checked.error) || "The wallet returned an invalid transaction.");
        err.code = "WALLET_TX_REJECTED";
        throw err;
      }
      if (!conn || conn.address !== c.address) { log("MINE", "The connected account changed while approving. Nothing was sent."); return; }
      if (!winStillCurrent(lock)) { abortWin(lock); return; }
      // The approval may have taken a long time: reload the chain and check the blockhash before sending.
      await loadChain(lock);
      if (!winStillCurrent(lock)) { abortWin(lock); return; }
      const expired = await blockhashExpired(bh.value, lock.rpc, lock);
      if (!winStillCurrent(lock)) { abortWin(lock); return; }
      if (!(await requireDevnet("Submitting a win", lock))) {
        if (lock.abandoned) return;
        if (seq !== runSeq || !sessionActive) { abortWin(lock); setStatus("idle", "Not mining"); return; }
        stopSession("The RPC is not confirmed to be Solana devnet.");
        setStatus("error", "Error");
        return;
      }
      // Last check before sending: nothing is awaited between this and sendTransaction.
      if (seq !== runSeq || !sessionActive || !conn || conn !== c || conn.address !== payoutAddr || !winStillCurrent(lock)) {
        abortWin(lock);
        return;
      }
      if (expired || solutionStale(minedChallenge, payoutAddr, guess)) {
        log("MINE", "Guess #" + guess.toString() + (expired
          ? " was not sent: the transaction expired while waiting for approval. Carrying on mining."
          : " is stale: the block or difficulty changed while waiting for approval. Nothing was sent. Carrying on mining."));
        startWorkers(lock);
        return;
      }
      setStatus("submit", "Submitting block…");
      let sig;
      try {
        sent = true;
        lock.sent = true;
        sig = await winRpc(lock, lock.rpc, "sendTransaction", [checked.base64, { encoding: "base64", preflightCommitment: "confirmed" }]);
      } catch (e) {
        if (!isRpcTimeout(e) && looksStale(e.message)) {
          carryOnFresh("Guess #" + guess.toString() + " was not accepted (" + e.message + "); it may be stale because someone else mined first.");
          return;
        }
        throw e;
      }
      log("TX", "Submitted " + sig.slice(0, 8) + "…", EXPLORER_TX + sig + "?cluster=devnet");
      let outcome;
      try {
        outcome = await waitForConfirmation(sig, lock);
      } catch (e) {
        if (!isRpcTimeout(e) && looksStale(e.message)) {
          carryOnFresh("Guess #" + guess.toString() + " failed on-chain (" + e.message + "); it may be stale because someone else mined first.");
          return;
        }
        throw e;
      }
      if (outcome !== "confirmed") throw new Error("Not confirmed in 60s: " + sig);
      lock.confirmed = true;
      log("OK", "Block confirmed! Rewards go to your connected wallet.");
      clearApprovalResult();
      await loadChain(lock);
      await refreshConnectedBalances();
      refreshFirstWinNote().catch(() => {});
      refreshFeed().catch(() => {});
      if (seq === runSeq && sessionActive) startWorkers(lock);
    } catch (e) {
      if (lock.abandoned) return;
      if (!sent && (seq !== runSeq || !sessionActive || winLock !== lock)) { abortWin(lock); return; }
      if (isRpcTimeout(e)) {
        log("ERROR", timeoutMessage(sent, lock.confirmed));
        if (seq === runSeq && sessionActive) {
          stopSession("");
          setStatus("error", "Error (devnet timed out)");
        }
        return;
      }
      log("ERROR", "Submit failed: " + e.message);
      if (e && e.code === "WALLET_TX_REJECTED") {
        if (seq === runSeq && sessionActive && winLock === lock) {
          const changed = /changed the transaction/.test(String(e.message || ""));
          const message = "[STOPPED] " + (changed
            ? "The wallet changed the transaction before signing it."
            : "The wallet returned an invalid transaction or signature.")
            + " Mining stopped. Nothing was sent.";
          // This unsent win is finished; stop without reporting a cancelled wallet approval.
          winLock = null;
          stopSession(message.slice("[STOPPED] ".length));
          setStatus("error", "Stopped");
          showWalletError(message);
        }
        return;
      }
      if (seq === runSeq && sessionActive) {
        setStatus("error", "Error");
        resumeWorkers();
      }
    }
  }


  // ---- First-win token account note, recent blocks, your blocks ----
  const FIRST_WIN_NOTE = Blocks ? Blocks.FIRST_WIN_NOTE
    : "Your first win includes a one-time deposit of about 0.00075 SOL to open your $SUMO account. It stays in your own account. Later wins only pay the tiny network fee.";
  const FEED_SIG_LIMIT = Blocks ? Blocks.FEED_LIMIT : 10;
  const FEED_SHOW = 8;
  const FEED_KEEP = 40; // Keep earlier cached wins for Your blocks without fetching more.
  const FEED_MS = 45000;
  const FEED_CACHE_KEY = "sumo.mine.blockCache.v2";
  const OLD_FEED_CACHE_KEY = "sumo.mine.blockCache.v1";
  let ataState = { owner: "", state: "unknown" };
  let feedBlocks = [];
  let feedBySig = {};
  let feedBusy = false;
  let feedDelay = FEED_MS;
  let feedTimer = null;
  let feedLoaded = false;
  let feedProblem = "";

  function rewardOwner() {
    if (conn) return conn.address;
    if (payout) return payout;
    return "";
  }

  async function readTokenAccountState(owner, lock) {
    const ata = S.associatedTokenAddress(owner, settings.mint);
    // Inside a win, use the win's own request so Stop cancels this check too.
    const info = lock
      ? await winRpc(lock, lock.rpc, "getAccountInfo", [ata.addressStr, { encoding: "base64", commitment: "confirmed" }])
      : await S.rpc(rpcUrl, "getAccountInfo", [ata.addressStr, { encoding: "base64", commitment: "confirmed" }]);
    return Blocks ? Blocks.tokenAccountState(info) : (!info || !("value" in info) ? "unknown" : (info.value ? "exists" : "missing"));
  }

  function renderFirstWinNote() {
    if (!el.firstWinNote) return;
    const owner = rewardOwner();
    const show = !!owner && ataState.owner === owner && ataState.state === "missing";
    el.firstWinNote.hidden = !show;
    el.firstWinNote.textContent = show ? FIRST_WIN_NOTE : "";
  }

  async function refreshFirstWinNote() {
    const owner = rewardOwner();
    if (!owner) {
      ataState = { owner: "", state: "unknown" };
      renderFirstWinNote();
      return;
    }
    try {
      const state = await readTokenAccountState(owner);
      if (rewardOwner() !== owner) return;
      ataState = { owner, state };
    } catch (_) {
      if (rewardOwner() !== owner) return;
      // Don't claim the account is missing if the check failed.
      if (ataState.owner !== owner) ataState = { owner, state: "unknown" };
    }
    renderFirstWinNote();
  }

  async function noteFirstWinIfNeeded(owner, lock) {
    if (!owner) return;
    try {
      const state = await readTokenAccountState(owner, lock);
      if (lock && lock.abandoned) return;
      ataState = { owner, state };
      renderFirstWinNote();
      if (state === "missing") log("NOTE", FIRST_WIN_NOTE);
    } catch (_) {
      // A failed check must not stop the win.
    }
  }

  function explorerAddress(addr) {
    return "https://explorer.solana.com/address/" + addr + "?cluster=devnet";
  }
  function explorerTx(sig) {
    return EXPLORER_TX + sig + "?cluster=devnet";
  }

  const B58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
  // A block entry is only used if every field has the expected shape (the cache is local storage).
  function validFeedBlock(b) {
    return !!b && typeof b === "object" && /^\d{1,20}$/.test(String(b.block))
      && typeof b.miner === "string" && B58_RE.test(b.miner)
      && /^\d{1,20}$/.test(String(b.reward))
      && typeof b.sig === "string" && SIG_RE.test(b.sig)
      && (b.time == null || Number.isFinite(b.time));
  }

  function loadFeedCache() {
    try {
      let raw = storageGet(FEED_CACHE_KEY);
      let migrate = false;
      if (!raw) {
        raw = storageGet(OLD_FEED_CACHE_KEY);
        migrate = !!raw;
      }
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") return;
      // v1 cached the post-mine count. Convert it instead of downloading those transactions again.
      const convert = (v) => {
        if (!migrate) return validFeedBlock(v) ? v : null;
        if (!validFeedBlock(v) || BigInt(v.block) < 1n) return null;
        return Object.assign({}, v, { block: (BigInt(v.block) - 1n).toString() });
      };
      if (saved.bySig && typeof saved.bySig === "object") {
        for (const [k, v] of Object.entries(saved.bySig)) {
          if (!SIG_RE.test(k)) continue;
          if (v === null) { feedBySig[k] = null; continue; }
          const c = convert(v);
          if (c && c.sig === k) feedBySig[k] = c;
        }
      }
      if (Array.isArray(saved.blocks) && Blocks) {
        feedBlocks = Blocks.mergeBlocks([], saved.blocks.map(convert).filter(Boolean)).slice(0, FEED_KEEP);
      }
      if (migrate) {
        saveFeedCache();
        storageRemove(OLD_FEED_CACHE_KEY);
      }
    } catch (_) {
      feedBySig = {};
      feedBlocks = [];
    }
  }

  function saveFeedCache() {
    try {
      const keys = Object.keys(feedBySig);
      if (keys.length > 80) {
        for (const k of keys.slice(0, keys.length - 80)) delete feedBySig[k];
      }
      storageSet(FEED_CACHE_KEY, JSON.stringify({ bySig: feedBySig, blocks: feedBlocks.slice(0, FEED_KEEP) }));
    } catch (_) {}
  }

  function addFeedLink(parent, href, text) {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = text;
    parent.appendChild(a);
    return a;
  }

  function renderBlockRow(list, b, opts) {
    const li = document.createElement("li");
    const block = document.createElement("span");
    block.className = "fb";
    block.textContent = "Block #" + b.block;
    li.appendChild(block);
    const who = document.createElement("span");
    if (opts && opts.tx) {
      addFeedLink(who, explorerTx(b.sig), "View transaction");
    } else {
      addFeedLink(who, explorerAddress(b.miner), Blocks ? Blocks.shortAddress(b.miner) : b.miner);
    }
    li.appendChild(who);
    const reward = document.createElement("span");
    reward.className = "fr";
    reward.textContent = (Blocks ? Blocks.formatSumo(b.reward) : b.reward) + " SUMO";
    li.appendChild(reward);
    const when = document.createElement("span");
    when.className = "ft";
    when.textContent = Blocks ? Blocks.timeAgo(b.time) : "";
    li.appendChild(when);
    list.appendChild(li);
  }

  function renderFeed() {
    if (!el.feedList) return;
    el.feedList.replaceChildren();
    const shown = feedBlocks.slice(0, FEED_SHOW);
    for (const b of shown) renderBlockRow(el.feedList, b, null);
    if (!el.feedStatus) return;
    if (feedProblem && !shown.length) el.feedStatus.textContent = feedProblem;
    else if (!shown.length && feedLoaded) el.feedStatus.textContent = "No mined blocks found in the latest devnet transactions.";
    else if (!shown.length) el.feedStatus.textContent = "Loading recent blocks…";
    else if (feedProblem) el.feedStatus.textContent = feedProblem;
    else el.feedStatus.textContent = "";
  }

  function renderYourBlocks() {
    if (!el.yourBlocks) return;
    const owner = conn ? conn.address : "";
    el.yourBlocks.hidden = !owner;
    if (!owner) return;
    const mine = Blocks ? Blocks.blocksForWallet(feedBlocks, owner) : feedBlocks.filter((b) => b.miner === owner);
    const total = Blocks ? Blocks.sumRewards(mine) : 0n;
    el.yourSummary.textContent = mine.length
      ? mine.length + (mine.length === 1 ? " block" : " blocks") + ", " + (Blocks ? Blocks.formatSumo(total) : total) + " SUMO"
      : "";
    el.yourList.replaceChildren();
    for (const b of mine) renderBlockRow(el.yourList, b, { tx: true });
    if (feedProblem && !feedBlocks.length) el.yourStatus.textContent = feedProblem;
    else if (!mine.length && feedLoaded) el.yourStatus.textContent = "None of this wallet's blocks are in the recent history checked.";
    else if (!feedLoaded) el.yourStatus.textContent = "Loading your blocks…";
    else el.yourStatus.textContent = "";
    el.yourNote.textContent = "Your blocks come from the recent transactions already loaded for this page (the latest " + FEED_SIG_LIMIT + " on each refresh, plus saved earlier ones). Not every older win is listed.";
  }

  function isRateLimited(e) {
    return Blocks ? Blocks.isRateLimited(e) : false;
  }

  let feedStarted = false;
  let feedRetryAfter = 0;

  async function refreshFeed() {
    if (feedBusy || !Blocks) return;
    if (document.hidden) return;
    feedBusy = true;
    try {
      const initial = !feedStarted;
      feedStarted = true;
      await Blocks.loadFeed({
        rpc: (method, params) => S.rpc(rpcUrl, method, params),
        config: settings.config,
        cache: feedBySig,
        initial,
        onUpdate: (parsed, cached) => {
          if (cached) {
            if (parsed) feedBlocks = Blocks.mergeBlocks(feedBlocks, [parsed]).slice(0, FEED_KEEP);
            return;
          }
          if (parsed) {
            feedBlocks = Blocks.mergeBlocks(feedBlocks, [parsed]).slice(0, FEED_KEEP);
            renderFeed();
            renderYourBlocks();
          }
          saveFeedCache();
        },
      });
      feedLoaded = true;
      feedProblem = "";
      feedDelay = FEED_MS;
      feedRetryAfter = 0;
    } catch (e) {
      feedLoaded = true;
      feedProblem = isRateLimited(e)
        ? "Recent blocks are temporarily unavailable because devnet is rate-limiting requests. Trying again shortly."
        : "Recent blocks could not be loaded from devnet. Trying again shortly.";
      feedDelay = Math.min(feedDelay * 2, 180000);
      feedRetryAfter = Date.now() + feedDelay;
    } finally {
      saveFeedCache();
      feedBusy = false;
      renderFeed();
      renderYourBlocks();
    }
  }

  function scheduleFeed() {
    if (feedTimer) clearTimeout(feedTimer);
    feedTimer = setTimeout(async () => {
      await refreshFeed();
      scheduleFeed();
    }, feedDelay);
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() >= feedRetryAfter) refreshFeed().catch(() => {});
  });

  // ---- Settings modal & below-card drawers ----
  let settingsLastFocus = null;
  function openSettings() {
    if (!el.settingsBackdrop) return;
    settingsLastFocus = document.activeElement;
    el.settingsBackdrop.hidden = false;
    if (el.btnSettings) el.btnSettings.setAttribute("aria-expanded", "true");
    if (el.btnSettingsClose) el.btnSettingsClose.focus();
  }
  function closeSettings() {
    if (!el.settingsBackdrop || el.settingsBackdrop.hidden) return;
    el.settingsBackdrop.hidden = true;
    if (el.btnSettings) el.btnSettings.setAttribute("aria-expanded", "false");
    const back = settingsLastFocus;
    settingsLastFocus = null;
    if (back && typeof back.focus === "function" && document.contains(back)) back.focus();
  }
  if (el.btnSettings) el.btnSettings.addEventListener("click", openSettings);
  if (el.btnSettingsClose) el.btnSettingsClose.addEventListener("click", closeSettings);
  if (el.settingsBackdrop) {
    el.settingsBackdrop.addEventListener("mousedown", (e) => {
      if (e.target === el.settingsBackdrop) closeSettings();
    });
  }
  function settingsFocusables() {
    const dialog = el.settingsDialog;
    if (!dialog) return [];
    return Array.from(dialog.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]')).filter((n) => {
      if (n.disabled || n.tabIndex < 0) return false;
      if (n.type === "hidden") return false;
      if (!n.getClientRects().length || getComputedStyle(n).visibility === "hidden") return false;
      for (let p = n.parentElement; p && p !== dialog; p = p.parentElement) {
        if (p.tagName === "DETAILS" && !p.open) {
          const summary = Array.from(p.children).find((c) => c.tagName === "SUMMARY");
          if (n !== summary) return false;
        }
      }
      return true;
    });
  }
  document.addEventListener("keydown", (e) => {
    if (!el.settingsBackdrop || el.settingsBackdrop.hidden) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeSettings();
      return;
    }
    if (e.key === "Tab") {
      const f = settingsFocusables();
      const dialog = el.settingsDialog;
      if (!f.length) { e.preventDefault(); dialog.focus(); return; }
      const first = f[0], last = f[f.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === dialog || !dialog.contains(active))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (active === last || !dialog.contains(active))) {
        e.preventDefault(); first.focus();
      }
    }
  });
  document.addEventListener("focusin", (e) => {
    if (el.settingsBackdrop && !el.settingsBackdrop.hidden && el.settingsDialog && !el.settingsDialog.contains(e.target)) {
      const f = settingsFocusables();
      (f[0] || el.settingsDialog).focus();
    }
  });

  window.addEventListener("storage", (e) => {
    if (e.key !== LS_FEE_SK && e.key !== null) return;
    try { if (e.storageArea && e.storageArea !== window.localStorage) return; } catch (_) { return; }
    syncFeeWallet().catch((err) => log("ERROR", err.message));
  });

  function wireDrawer(btn, panel, showLabel, hideLabel) {
    if (!btn || !panel) return;
    btn.addEventListener("click", () => {
      const opening = panel.hidden;
      panel.hidden = !opening;
      btn.setAttribute("aria-pressed", opening ? "true" : "false");
      btn.textContent = opening ? hideLabel : showLabel;
    });
  }
  wireDrawer(el.btnToggleActivity, el.panelActivity, "Show activity", "Hide activity");
  wireDrawer(el.btnToggleStats, el.panelStats, "Show stats", "Hide stats");

  if (el.tempWallet) {
    el.tempWallet.addEventListener("toggle", () => {
      if (el.tempWallet.open && !feeKp) {
        ensureFeeWallet().then(() => refreshBalances()).catch((e) => log("ERROR", e.message));
      }
    });
  }

  // ---- UI wiring ----
  el.btnPayoutCheck.addEventListener("click", async () => {
    await ensureFeeWallet();
    el.payoutError.textContent = "";
    el.payoutError.style.display = "none";
    const r = S.validatePayoutAddress(el.payoutInput.value, settings, feeAddrStr());
    if (!r.ok) {
      el.payoutError.textContent = r.error;
      el.payoutError.style.display = "block";
      el.payoutConfirmBox.hidden = true;
      return;
    }
    pendingPayout = r.address;
    el.payoutConfirmAddr.textContent = r.address;
    el.payoutConfirmBox.hidden = false;
  });
  el.btnPayoutConfirm.addEventListener("click", () => {
    if (!pendingPayout) return;
    payout = pendingPayout;
    refreshFirstWinNote().catch(() => {});
    storageSet(LS_PAYOUT, payout);
    pendingPayout = null;
    el.payoutInput.value = "";
    showPayoutUI();
    log("PAYOUT", "Saved payout address.");
    showModeNote();
    refreshBalances();
    updateStartEnabled();
  });
  el.btnPayoutCancel.addEventListener("click", () => {
    pendingPayout = null;
    el.payoutConfirmBox.hidden = true;
  });
  el.btnPayoutChange.addEventListener("click", () => {
    payout = "";
    storageRemove(LS_PAYOUT);
    showPayoutUI();
    updateStartEnabled();
  });

  el.btnCopyFee.addEventListener("click", async () => {
    await ensureFeeWallet();
    try {
      await navigator.clipboard.writeText(feeAddrStr());
      log("FEE", "Fee wallet address copied.");
    } catch (_) {
      prompt("Copy this fee wallet address:", feeAddrStr());
    }
  });
  el.btnFaucet.addEventListener("click", () => {
    window.open(FAUCET, "_blank", "noopener,noreferrer");
  });
  el.btnRefresh.addEventListener("click", () => {
    ensureFeeWallet().then(() => refreshBalances()).then(() => loadChain()).catch((e) => log("ERROR", e.message));
  });
  el.btnSweep.addEventListener("click", () => {
    ensureFeeWallet().then(() => sweepSol()).catch((e) => { log("ERROR", e.message); alert(e.message); });
  });
  el.btnForget.addEventListener("click", () => {
    forgetFeeWallet().catch((e) => log("ERROR", e.message));
  });

  let starting = false;
  el.btnStart.addEventListener("click", async () => {
    if (document.hidden) {
      alert("This tab is in the background. Bring it to the front, then start mining.");
      return;
    }
    if (starting || mining || winLock) return;
    if (el.walletError.textContent.indexOf("[STOPPED] The wallet ") === 0) showWalletError("");
    starting = true;
    el.btnStart.disabled = true;
    const feeChangesAtStart = feeChangeCount;
    const startMode = activeMode();
    try {
      if (!(await requireDevnet("Mining"))) return;
      if (activeMode() === "wallet") {
        const bal = await refreshConnectedBalances();
        if (bal === null) { log("ERROR", "Mining not started: could not check the connected wallet's devnet SOL balance."); return; }
        if (bal < MIN_FEE_SOL * UNIT) {
          log("WALLET", "Mining not started: the connected wallet has " + fmtSol(bal) + " devnet SOL. Get free devnet SOL from the faucet (" + FAUCET + "), then Refresh balances.");
          el.walletLow.hidden = false;
          return;
        }
      } else if (activeMode() === "none") {
        return;
      }
      if (!chain) await loadChain();
      if (winLock || sessionActive) return;
      if (activeMode() === "none") return;
      if (startMode === "temp" || activeMode() === "temp") {
        if (activeMode() === "temp" && (!feeKp || !feeMatchesStorage() || feeChangeCount !== feeChangesAtStart)) {
          syncFeeWallet().catch((e) => log("ERROR", e.message));
          log("MINE", "Mining not started: the temporary fee wallet changed in another tab.");
          return;
        }
      }
      if (activeMode() === "wallet" && (!walletSupportsDevnet(conn.wallet) || !walletSupportsConnectAndSign(conn.wallet))) return;
      runSeq++;
      startWorkers();
    } catch (e) {
      log("ERROR", e.message);
    } finally {
      starting = false;
      updateStartEnabled();
    }
  });
  el.btnStop.addEventListener("click", () => {
    stopSession("Stopped by you.");
  });

  const maxThreads = Math.max(1, navigator.hardwareConcurrency || 4);
  const defaultThreads = Math.min(4, Math.max(1, Math.floor(maxThreads / 2)));
  el.threadRange.max = String(maxThreads);
  el.threadRange.value = String(defaultThreads);
  el.threadLabel.textContent = defaultThreads + " / " + maxThreads;
  el.threadRange.addEventListener("input", () => {
    el.threadLabel.textContent = el.threadRange.value + " / " + maxThreads;
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      el.bgNotice.hidden = false;
      if (mining) setStatus("paused", "Paused (background tab)");
    } else {
      el.bgNotice.hidden = true;
      if (mining) setStatus("mining", "Mining");
    }
  });

  el.btnRpcSave.addEventListener("click", async () => {
    const r = S.validateRpcUrl(el.rpcInput.value);
    if (!r.ok) { alert(r.error); return; }
    el.btnRpcSave.disabled = true;
    try {
      await S.verifyDevnetRpc(r.url);
    } catch (e) {
      alert(e.message);
      log("ERROR", "RPC not saved: " + e.message);
      return;
    } finally {
      el.btnRpcSave.disabled = false;
    }
    rpcUrl = r.url;
    if (!storageSet(LS_RPC, rpcUrl)) log("WARN", "Browser storage is unavailable, so this RPC is only used until the page is reloaded.");
    log("RPC", "Saved custom devnet RPC (genesis hash checked).");
    loadChain().then(refreshBalances).catch((e) => log("ERROR", e.message));
  });

  el.btnBench.addEventListener("click", () => {
    el.benchResult.textContent = "Running 5s benchmark…";
    const challenge = new Uint8Array(32);
    const payoutB = new Uint8Array(32);
    crypto.getRandomValues(challenge);
    crypto.getRandomValues(payoutB);
    const prefix = new Uint8Array(64);
    prefix.set(challenge); prefix.set(payoutB, 32);
    const st = sha256Prefix64(prefix);
    const target = 0n; // never win
    let guess = 0n;
    let hashed = 0;
    const t0 = performance.now();
    function tick() {
      for (let i = 0; i < 2000; i++) {
        const h = sha256FinishGuess(st, guess);
        if (workValue(h) <= target) { /* unreachable */ }
        guess++;
        hashed++;
      }
      if (performance.now() - t0 < 5000) {
        setTimeout(tick, 0);
      } else {
        const secs = (performance.now() - t0) / 1000;
        const rate = hashed / secs;
        el.benchResult.textContent = "≈ " + fmtRate(rate) + " on 1 thread (this device).";
        log("BENCH", el.benchResult.textContent);
      }
    }
    tick();
  });

  el.btnWalletDisconnect.addEventListener("click", () => { disconnectWallet().catch((e) => log("ERROR", e.message)); });
  el.btnWalletRefresh.addEventListener("click", () => {
    refreshConnectedBalances().then(() => loadChain()).catch((e) => log("ERROR", e.message));
  });
  el.btnWalletFaucet.addEventListener("click", () => {
    window.open(FAUCET, "_blank", "noopener,noreferrer");
  });
  if (WUI) {
    WUI.onChange(() => {
      // An automatic connection becomes ambiguous if another wallet with the same name appears.
      // A wallet the user chose manually stays connected.
      if (conn && conn.silent && WUI.isDuplicateName(conn.wallet)) {
        const message = "More than one wallet named " + String(conn.wallet.name || "wallet") + " was found. Choose which one to connect.";
        clearConnection(message);
        showWalletError(message);
      }
    });
    WUI.init({
      connect: (w, opts) => connectWallet(w, opts),
      disconnect: () => { disconnectWallet().catch((e) => log("ERROR", e.message)); },
      log,
    });
  }
  showWalletUI();

  // boot
  el.rpcInput.value = rpcUrl;
  setStatus("idle", "Not mining");
  const hasSavedTemp = !!(storageGet(LS_FEE_SK) || payout);
  const feeLoading = hasSavedTemp ? ensureFeeWallet() : Promise.resolve(null);
  feeReady = feeLoading.catch(function () {});
  feeLoading.then(function () {
    if (!feeKp) el.feeAddr.textContent = "Not created yet";
    showPayoutUI();
    log("BOOT", "Devnet browser miner ready. Network: " + settings.network + ".");
    if (storageBroken) log("WARN", "Browser storage is unavailable, so the fee wallet and payout address will not be remembered after a reload.");
    if (restoredPayoutDropped) log("PAYOUT", "The saved payout address was not valid and has been cleared. Please enter it again.");
    if (storedRpc && rpcUrl === DEFAULT_RPC && storedRpc !== DEFAULT_RPC) log("WARN", "The saved RPC URL was not valid and was ignored.");
    if (rpcUrl !== DEFAULT_RPC) {
      return S.verifyDevnetRpc(rpcUrl).then(function () {
        log("RPC", "Saved custom RPC checked: Solana devnet.");
      }, function (e) {
        log("ERROR", "Saved custom RPC rejected: " + e.message + " Using the default devnet RPC instead.");
        rpcUrl = DEFAULT_RPC;
        storageRemove(LS_RPC);
        el.rpcInput.value = rpcUrl;
      });
    }
    return null;
  }).then(function () {
    loadFeedCache();
    renderFeed();
    renderYourBlocks();
    refreshFeed().then(scheduleFeed, scheduleFeed);
    refreshFirstWinNote().catch(() => {});
    return loadChain().then(function () {
      log("CHAIN", "Loaded block #" + chain.blocksMined + ", difficulty " + chain.difficultyBits.toFixed(1) + " bits.");
    }, function (e) {
      log("ERROR", e.message);
      setStatus("error", "Error");
    });
  }).then(function () {
    // Whenever a temporary fee wallet exists, always read its balance even if no payout is saved.
    if (feeKp) return refreshBalances();
    return null;
  }).catch(function (e) {
    log("ERROR", e.message);
    setStatus("error", "Error");
  }).finally(updateStartEnabled);
})();
