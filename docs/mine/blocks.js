/* $SUMO block history helpers. Reads BlockMined events from devnet transactions.
   No network calls here: mine.js fetches, this file only parses and formats. */
(function (root) {
  "use strict";

  const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  // First 8 bytes of sha256("event:BlockMined"), base64 "33lpgwHVBfE=".
  const BLOCK_MINED_DISC = Uint8Array.from([0xdf, 0x79, 0x69, 0x83, 0x01, 0xd5, 0x05, 0xf1]);
  const EVENT_LEN = 88; // 8 discriminator + u64 + pubkey + u64 + u64 + u64 + u64 + i64
  const SUMO_UNIT = 1000000000n;

  function b58encode(bytes) {
    let n = 0n;
    for (const b of bytes) n = n * 256n + BigInt(b);
    let s = "";
    while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
    for (const b of bytes) { if (b === 0) s = "1" + s; else break; }
    return s;
  }

  function b64decode(b64) {
    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(b64, "base64"));
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  }

  function readU64(d, o) {
    return new DataView(d.buffer, d.byteOffset, d.byteLength).getBigUint64(o, true);
  }
  function readI64(d, o) {
    return new DataView(d.buffer, d.byteOffset, d.byteLength).getBigInt64(o, true);
  }

  // Decode one "Program data:" payload. Returns null unless it is a BlockMined event.
  function decodeBlockMined(b64) {
    let raw;
    try { raw = b64decode(String(b64 || "").trim()); } catch (_) { return null; }
    if (raw.length !== EVENT_LEN) return null;
    for (let i = 0; i < 8; i++) if (raw[i] !== BLOCK_MINED_DISC[i]) return null;
    let o = 8;
    // The event stores blocks_mined after the program increments it. The site's "Devnet block"
    // counter and the miner name the block being mined by the count before it was solved,
    // starting at #0. Show that same number: the block this miner won.
    const height = readU64(raw, o); o += 8;
    const miner = b58encode(raw.slice(o, o + 32)); o += 32;
    o += 8; // guess #, not shown
    const reward = readU64(raw, o); o += 8;
    o += 8; // total minted
    o += 8; // target
    const timestamp = readI64(raw, o);
    if (height < 1n) return null;
    const block = height - 1n;
    return { block: block.toString(), miner, reward: reward.toString(), timestamp: Number(timestamp) };
  }

  const SUMO_PROGRAM_ID = "6h1PqXArg2Ap1CJdR1hXXWhqSrzkeboqi5cx1y44NvTW";
  const INVOKE_RE = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) invoke \[(\d+)\]$/;
  const EXIT_RE = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) (?:success|failed: .*)$/;

  // Read BlockMined events from transaction logs, tracking which program is running.
  // "Program data:" is emitted by the program on top of the invoke stack, so an event only
  // counts while that program is the SUMO program. Returns the events in log order, or null
  // if the logs are truncated or the invoke stack does not add up (then nothing is trusted).
  function sumoBlockEvents(logs, programId) {
    const want = programId || SUMO_PROGRAM_ID;
    const stack = [];
    const events = [];
    for (const line of logs) {
      if (typeof line !== "string") continue;
      if (line === "Log truncated") return null;
      let m = INVOKE_RE.exec(line);
      if (m) {
        if (Number(m[2]) !== stack.length + 1) return null;
        stack.push(m[1]);
        continue;
      }
      m = EXIT_RE.exec(line);
      if (m) {
        if (!stack.length || stack[stack.length - 1] !== m[1]) return null;
        stack.pop();
        continue;
      }
      if (!line.startsWith("Program data: ")) continue;
      if (!stack.length || stack[stack.length - 1] !== want) continue;
      const ev = decodeBlockMined(line.slice("Program data: ".length));
      if (ev) events.push(ev);
    }
    return events;
  }

  // Parse one getTransaction result. Failed transactions, non-mining transactions and
  // lookalike events emitted by any program other than SUMO return null.
  function parseMinedTransaction(tx, signature, programId) {
    if (!tx || !tx.meta || tx.meta.err) return null;
    const logs = tx.meta.logMessages;
    if (!Array.isArray(logs)) return null;
    const events = sumoBlockEvents(logs, programId);
    if (!events || !events.length) return null;
    const found = events[0];
    const time = Number.isSafeInteger(tx.blockTime) ? tx.blockTime : found.timestamp;
    return {
      sig: String(signature || ""),
      block: found.block,
      miner: found.miner,
      reward: found.reward,
      time: Number.isFinite(time) ? time : null,
    };
  }

  function b58decode(s) {
    if (typeof s !== "string" || !s.length) return null;
    let n = 0n;
    for (const c of s) {
      const i = B58.indexOf(c);
      if (i < 0) return null;
      n = n * 58n + BigInt(i);
    }
    const bytes = [];
    while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
    for (const c of s) { if (c === "1") bytes.unshift(0); else break; }
    return Uint8Array.from(bytes);
  }

  const B58_KEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const B58_SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

  // A block entry is only used if every field has the expected shape and the signature
  // really is a 64-byte transaction signature (it becomes an explorer link).
  function validFeedBlock(b) {
    if (!b || typeof b !== "object") return false;
    if (!/^\d{1,20}$/.test(String(b.block)) || !/^\d{1,20}$/.test(String(b.reward))) return false;
    if (typeof b.miner !== "string" || !B58_KEY_RE.test(b.miner)) return false;
    const miner = b58decode(b.miner);
    if (!miner || miner.length !== 32) return false;
    if (typeof b.sig !== "string" || !B58_SIG_RE.test(b.sig)) return false;
    const sig = b58decode(b.sig);
    if (!sig || sig.length !== 64) return false;
    return b.time == null || Number.isFinite(b.time);
  }

  // Keep one entry per block number, newest block first.
  function mergeBlocks(existing, incoming) {
    const byBlock = new Map();
    for (const b of existing || []) if (b && b.block) byBlock.set(String(b.block), b);
    for (const b of incoming || []) if (b && b.block) byBlock.set(String(b.block), b);
    return Array.from(byBlock.values()).sort((a, b) => {
      const d = BigInt(b.block) - BigInt(a.block);
      return d > 0n ? 1 : d < 0n ? -1 : 0;
    });
  }

  function blocksForWallet(blocks, address) {
    if (!address) return [];
    return (blocks || []).filter((b) => b && b.miner === address);
  }

  function sumRewards(blocks) {
    let total = 0n;
    for (const b of blocks || []) {
      try { total += BigInt(b.reward); } catch (_) {}
    }
    return total;
  }

  function formatSumo(units) {
    let n;
    try { n = BigInt(units); } catch (_) { return "0"; }
    const whole = n / SUMO_UNIT;
    const frac = n % SUMO_UNIT;
    if (frac === 0n) return whole.toLocaleString("en-GB");
    const f = frac.toString().padStart(9, "0").replace(/0+$/, "");
    return whole.toLocaleString("en-GB") + "." + f;
  }

  function shortAddress(a) {
    const s = String(a || "");
    return s.length > 10 ? s.slice(0, 4) + "…" + s.slice(-4) : s;
  }

  function timeAgo(unixSeconds, nowMs) {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return "time unknown";
    const ago = Math.max(0, Math.round((nowMs == null ? Date.now() : nowMs) / 1000 - unixSeconds));
    if (ago < 45) return "just now";
    if (ago < 90) return "1 min ago";
    if (ago < 3600) return Math.round(ago / 60) + " min ago";
    if (ago < 7200) return "1 hour ago";
    if (ago < 86400) return Math.round(ago / 3600) + " hours ago";
    if (ago < 172800) return "1 day ago";
    return Math.round(ago / 86400) + " days ago";
  }

  // getAccountInfo result: missing account means the first win must open it.
  // Returns "missing", "exists", or "unknown" if the reply is not usable.
  function tokenAccountState(info) {
    if (!info || typeof info !== "object" || !("value" in info)) return "unknown";
    return info.value ? "exists" : "missing";
  }

  const APPROVAL_TAIL = " so this block wasn't claimed. Nothing was sent. Still mining…";

  // Classify a wallet signTransaction error. Returns "rejected", "closed", "timeout" or null.
  function classifyWalletApprovalError(e) {
    if (!e) return null;
    const code = e.code;
    const name = String(e.name || "");
    const msg = String(e.message || e.reason || e || "");
    const text = name + " " + msg;
    if (code === "RPC_TIMEOUT" || code === "RPC_CANCELLED") return null;
    if (/time(?:d)?\s*out|timeout|expired/i.test(text) || name === "TimeoutError") return "timeout";
    if (/closed|dismiss|popup|window was closed|user closed/i.test(text)) return "closed";
    if (code === 4001 || code === "4001" || /reject|denied|declin|cancel/i.test(text)) return "rejected";
    return null;
  }

  function approvalMessage(kind) {
    if (kind === "rejected") return "You rejected the wallet approval," + APPROVAL_TAIL;
    if (kind === "closed") return "The wallet approval was closed," + APPROVAL_TAIL;
    if (kind === "timeout") return "The wallet approval timed out," + APPROVAL_TAIL;
    return "The wallet approval timed out (or was cancelled)," + APPROVAL_TAIL;
  }

  const FIRST_WIN_NOTE = "Your first win includes a one-time deposit of about 0.00075 SOL to open your $SUMO account. It stays in your own account. Later wins only pay the tiny network fee.";

  const FEED_LIMIT = 10;
  // Read at load time by the page; the defaults keep a fresh visit well under public RPC limits.
  const FEED_TIMING = { start: 500, spacing: 600, backoff: 2000, retries: 3 };

  function isRateLimited(e) {
    if (!e) return false;
    if (typeof e === "object" && (String(e.status) === "429" || String(e.code) === "429")) return true;
    return /429|rate.?limit|too many requests/i.test(String((e && e.message) || e || ""));
  }

  // Fetch only the latest transactions, one at a time. Cached results (including non-mining
  // transactions, stored as null) are reused. A 429 retries the same request only.
  async function loadFeed(o) {
    const timing = Object.assign({}, FEED_TIMING, o.timing || {});
    const sleep = o.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const cache = o.cache;

    async function request(method, params, initialWait) {
      let wait = initialWait;
      for (let attempt = 0; ; attempt++) {
        if (wait > 0) await sleep(wait);
        try {
          return await o.rpc(method, params);
        } catch (e) {
          if (!isRateLimited(e) || attempt >= timing.retries) throw e;
          wait = timing.backoff * Math.pow(2, attempt);
        }
      }
    }

    const sigs = await request("getSignaturesForAddress",
      [o.config, { limit: FEED_LIMIT, commitment: "confirmed" }], o.initial ? timing.start : 0);
    if (!Array.isArray(sigs)) throw new Error("Unexpected signature list.");

    const seen = new Set();
    for (const s of sigs.slice(0, FEED_LIMIT)) {
      if (!s || !s.signature || seen.has(s.signature)) continue;
      seen.add(s.signature);
      if (s.err) { cache[s.signature] = null; continue; }
      if (Object.prototype.hasOwnProperty.call(cache, s.signature)) {
        if (cache[s.signature] && o.onUpdate) o.onUpdate(cache[s.signature], true);
        continue;
      }
      const tx = await request("getTransaction",
        [s.signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }],
        timing.spacing);
      // Not available yet: don't remember it as "not a block", so the next refresh tries again.
      if (!tx) continue;
      let parsed = parseMinedTransaction(tx, s.signature, o.programId);
      // Fresh entries get the same shape and signature checks as cached ones.
      if (parsed && (!validFeedBlock(parsed) || parsed.sig !== s.signature)) parsed = null;
      cache[s.signature] = parsed;
      if (o.onUpdate) o.onUpdate(parsed, false);
    }
  }

  const api = {
    FEED_LIMIT, FEED_TIMING, isRateLimited, loadFeed,
    BLOCK_MINED_DISC, SUMO_PROGRAM_ID, decodeBlockMined, parseMinedTransaction, sumoBlockEvents, validFeedBlock, b58decode, mergeBlocks, blocksForWallet,
    sumRewards, formatSumo, shortAddress, timeAgo, tokenAccountState,
    classifyWalletApprovalError, approvalMessage, FIRST_WIN_NOTE, b58encode,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SumoBlocks = api;
})(typeof self !== "undefined" ? self : globalThis);
