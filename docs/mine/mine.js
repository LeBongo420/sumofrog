/* Sumo Frog — Devnet Browser Miner (main thread). Local static files only. */
(function () {
  "use strict";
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
    guessNum: $("guess-num"),
    blockNum: $("block-num"),
    difficulty: $("difficulty"),
    supply: $("supply"),
    statusBadge: $("status-badge"),
    bgNotice: $("bg-notice"),
    activity: $("activity"),
    startReason: $("start-reason"),
    rpcInput: $("rpc-input"),
    btnRpcSave: $("btn-rpc-save"),
    btnBench: $("btn-bench"),
    benchResult: $("bench-result"),
    advanced: $("advanced"),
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
    return (Number(lamports) / UNIT).toFixed(6);
  }
  function fmtSumo(amount) {
    return (Number(amount) / UNIT).toFixed(4);
  }
  function fmtRate(r) {
    if (r >= 1e6) return (r / 1e6).toFixed(2) + " MH/s";
    if (r >= 1e3) return (r / 1e3).toFixed(2) + " kH/s";
    return Math.round(r) + " H/s";
  }

  async function loadFeeWallet() {
    const skHex = storageGet(LS_FEE_SK);
    if (skHex) {
      try {
        const sk = new Uint8Array(skHex.match(/.{1,2}/g).map((b) => parseInt(b, 16)));
        feeKp = await S.keypairFromSecret(sk);
        return;
      } catch (_) { /* fall through */ }
    }
    feeKp = await S.generateKeypair();
    storageSet(LS_FEE_SK, [...feeKp.secretKey].map((b) => b.toString(16).padStart(2, "0")).join(""));
    log("FEE", "Created a new temporary fee wallet in this browser.");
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

  function updateStartEnabled() {
    let reason = "";
    if (!payout) reason = "Confirm a payout address first.";
    else if (!feeKp) reason = "Fee wallet missing.";
    else if (chain && Number(el.feeSol.dataset.lamports || 0) < MIN_FEE_SOL * UNIT) {
      reason = "Fee wallet needs a little devnet SOL (open the faucet, then Refresh).";
    } else if (!chain) reason = "Loading chain state…";
    el.startReason.textContent = reason;
    el.btnStart.disabled = !!reason || mining;
    el.btnStop.disabled = !mining;
    el.threadRange.disabled = mining;
  }

  // Returns the fee wallet balance in lamports, or null if it could not be read.
  // The fee wallet balance is always refreshed, even when no payout address is saved yet.
  async function refreshBalances() {
    if (!feeKp) return null;
    let lamports = null;
    try {
      const feeInfo = await S.rpc(rpcUrl, "getBalance", [feeAddrStr(), { commitment: "confirmed" }]);
      lamports = Number(feeInfo.value || 0);
      el.feeSol.textContent = fmtSol(lamports) + " SOL";
      el.feeSol.dataset.lamports = String(lamports);
    } catch (e) {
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

  async function loadChain() {
    const info = await S.rpc(rpcUrl, "getAccountInfo", [settings.config, { encoding: "base64", commitment: "confirmed" }]);
    if (!info.value) throw new Error("Config account not found on this RPC.");
    const raw = S.b64decode(info.value.data[0]);
    chain = S.decodeConfig(raw);
    el.blockNum.textContent = String(chain.blocksMined);
    el.difficulty.textContent = chain.difficultyBits.toFixed(1) + " bits";
    el.supply.textContent = fmtSumo(chain.totalMinted) + " / " + fmtSumo(chain.maxSupply);
    return chain;
  }

  function stopWorkers() {
    for (const w of workers) {
      try { w.postMessage({ type: "stop" }); w.terminate(); } catch (_) {}
    }
    workers = [];
    mining = false;
    if (rateTimer) { clearInterval(rateTimer); rateTimer = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function startWorkers() {
    stopWorkers();
    const n = Number(el.threadRange.value) || 1;
    const challenge = chain.challenge;
    const payoutBytes = S.b58decode(payout);
    const startGuess = BigInt("0x" + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("")) & ((1n << 62n) - 1n);
    totalHashes = 0;
    sessionGuesses = 0n;
    lastHashSample = { t: performance.now(), h: 0 };
    hashRate = 0;
    mining = true;
    setStatus("mining", "[MINING]");
    log("MINE", "Started with " + n + " thread" + (n === 1 ? "" : "s") + ". Block #" + chain.blocksMined + ", difficulty " + chain.difficultyBits.toFixed(1) + " bits.");

    for (let i = 0; i < n; i++) {
      const w = new Worker("worker.js");
      w.onmessage = onWorkerMessage;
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
        if (chain.blocksMined !== prev) {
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
      const guess = BigInt(msg.guess);
      log("WIN", "Winning guess #" + guess.toString() + " found — submitting…");
      setStatus("submit", "[SUBMITTING WIN]");
      stopWorkers();
      submitWin(guess).catch((e) => {
        log("ERROR", "Submit failed: " + e.message);
        setStatus("error", "[ERROR]");
        updateStartEnabled();
      });
    }
  }

  async function submitWin(guess) {
    if (!(await requireDevnet("Submitting a win"))) throw new Error("Win not submitted: the RPC is not confirmed to be Solana devnet.");
    await loadChain();
    // Re-check locally
    const payoutBytes = S.b58decode(payout);
    const h = (typeof powHash === "function" ? powHash : null);
    // use SumoSolana + sha256 via worker helpers exposed on window from sha256.js
    const preHash = (function () {
      const api = (typeof powHash !== "undefined") ? { powHash, workValue } : null;
      if (!api) throw new Error("sha256 helpers missing");
      const digest = api.powHash(chain.challenge, payoutBytes, guess);
      if (api.workValue(digest) > chain.target) throw new Error("Guess no longer valid (stale challenge or target).");
      return digest;
    })();
    void preHash;

    const ata = S.associatedTokenAddress(payout, settings.mint);
    const bh = await S.rpc(rpcUrl, "getLatestBlockhash", [{ commitment: "confirmed" }]);
    const built = await S.buildMineToTx({
      programId: settings.program_id,
      feePayer: feeKp.publicKey,
      feeSecret: feeKp.secretKey,
      payout,
      config: settings.config,
      mint: settings.mint,
      payoutAta: ata.addressStr,
      challenge: chain.challenge,
      guess,
      recentBlockhash: bh.value.blockhash,
    });

    // Prefer simulate first to catch errors without spending (still ok to send on success)
    try {
      const sim = await S.rpc(rpcUrl, "simulateTransaction", [
        built.base64,
        { encoding: "base64", commitment: "confirmed", sigVerify: true },
      ]);
      if (sim.value && sim.value.err) {
        throw new Error("Simulation failed: " + JSON.stringify(sim.value.err));
      }
    } catch (e) {
      // If simulate itself 429s, still attempt send
      if (!/Simulation failed/.test(e.message)) log("WARN", "simulate: " + e.message);
      else throw e;
    }

    const sig = await S.rpc(rpcUrl, "sendTransaction", [
      built.base64,
      { encoding: "base64", preflightCommitment: "confirmed" },
    ]);
    log("TX", "Submitted " + sig.slice(0, 8) + "…", EXPLORER_TX + sig + "?cluster=devnet");

    const outcome = await waitForConfirmation(sig);
    if (outcome === "confirmed") {
        log("OK", "Block confirmed! Rewards go to your payout address.");
        setStatus("idle", "[IDLE]");
        await loadChain();
        await refreshBalances();
        updateStartEnabled();
        return;
    }
    throw new Error("Not confirmed in 60s: " + sig);
  }

  // Poll a signature for up to 60s. Returns "confirmed", or throws on an on-chain error.
  // Returns "timeout" if it never confirms.
  async function waitForConfirmation(sig) {
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const st = await S.rpc(rpcUrl, "getSignatureStatuses", [[sig]]);
      const v = st.value && st.value[0];
      if (v && (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized")) {
        if (v.err) throw new Error("On-chain error: " + JSON.stringify(v.err));
        return "confirmed";
      }
    }
    return "timeout";
  }

  // Refuse to mine, sweep or save an RPC unless it really is Solana devnet.
  async function requireDevnet(action) {
    try {
      await S.verifyDevnetRpc(rpcUrl);
      return true;
    } catch (e) {
      log("ERROR", action + " blocked: " + e.message);
      setStatus("error", "[ERROR]");
      return false;
    }
  }

  async function sweepSol() {
    if (!feeKp || !payout) return;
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
    const built = await S.buildSweepTx({
      feePayer: feeKp.publicKey,
      feeSecret: feeKp.secretKey,
      dest: payout,
      lamports: amount,
      recentBlockhash: bh.value.blockhash,
    });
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
    stopWorkers();
    storageRemove(LS_FEE_SK);
    loadFeeWallet().then(function () {
      el.feeAddr.textContent = feeAddrStr();
      refreshBalances();
      log("FEE", "New temporary fee wallet created.");
    });
  }

  // ---- UI wiring ----
  el.btnPayoutCheck.addEventListener("click", () => {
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
    storageSet(LS_PAYOUT, payout);
    pendingPayout = null;
    el.payoutInput.value = "";
    showPayoutUI();
    log("PAYOUT", "Saved payout address.");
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
    refreshBalances().then(() => loadChain()).catch((e) => log("ERROR", e.message));
  });
  el.btnSweep.addEventListener("click", () => {
    sweepSol().catch((e) => { log("ERROR", e.message); alert(e.message); });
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
    if (starting || mining) return;
    starting = true;
    el.btnStart.disabled = true;
    try {
      if (!(await requireDevnet("Mining"))) return;
      if (!chain) await loadChain();
      startWorkers();
    } catch (e) {
      log("ERROR", e.message);
    } finally {
      starting = false;
      updateStartEnabled();
    }
  });
  el.btnStop.addEventListener("click", () => {
    stopWorkers();
    setStatus("idle", "[IDLE]");
    log("MINE", "Stopped.");
    updateStartEnabled();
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
      if (mining) setStatus("paused", "[PAUSED — TAB IN BACKGROUND]");
    } else {
      el.bgNotice.hidden = true;
      if (mining) setStatus("mining", "[MINING]");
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

  // boot
  el.rpcInput.value = rpcUrl;
  setStatus("idle", "[IDLE]");
  loadFeeWallet().then(function () {
    el.feeAddr.textContent = feeAddrStr();
    if (payout) {
      // Check again now that the fee wallet is known (a saved payout must not be the fee wallet).
      const again = S.validatePayoutAddress(payout, settings, feeAddrStr());
      if (again.ok) payout = again.address;
      else { payout = ""; restoredPayoutDropped = true; storageRemove(LS_PAYOUT); }
    }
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
    return loadChain().then(function () {
      log("CHAIN", "Loaded block #" + chain.blocksMined + ", difficulty " + chain.difficultyBits.toFixed(1) + " bits.");
    }, function (e) {
      log("ERROR", e.message);
      setStatus("error", "[ERROR]");
    });
  }).then(function () {
    // Always read the fee wallet balance, even if chain state failed to load or no payout is saved.
    return refreshBalances();
  }).catch(function (e) {
    log("ERROR", e.message);
    setStatus("error", "[ERROR]");
  }).finally(updateStartEnabled);
})();
