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
    const block = readU64(raw, o); o += 8;
    const miner = b58encode(raw.slice(o, o + 32)); o += 32;
    o += 8; // guess #, not shown
    const reward = readU64(raw, o); o += 8;
    o += 8; // total minted
    o += 8; // target
    const timestamp = readI64(raw, o);
    if (block < 1n) return null;
    return { block: block.toString(), miner, reward: reward.toString(), timestamp: Number(timestamp) };
  }

  // Parse one getTransaction result. Failed transactions and non-mining transactions return null.
  function parseMinedTransaction(tx, signature) {
    if (!tx || !tx.meta || tx.meta.err) return null;
    const logs = tx.meta.logMessages;
    if (!Array.isArray(logs)) return null;
    let found = null;
    for (const line of logs) {
      if (typeof line !== "string" || !line.startsWith("Program data: ")) continue;
      const ev = decodeBlockMined(line.slice("Program data: ".length));
      if (ev) { found = ev; break; }
    }
    if (!found) return null;
    const time = Number.isSafeInteger(tx.blockTime) ? tx.blockTime : found.timestamp;
    return {
      sig: String(signature || ""),
      block: found.block,
      miner: found.miner,
      reward: found.reward,
      time: Number.isFinite(time) ? time : null,
    };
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

  const api = {
    BLOCK_MINED_DISC, decodeBlockMined, parseMinedTransaction, mergeBlocks, blocksForWallet,
    sumRewards, formatSumo, shortAddress, timeAgo, tokenAccountState,
    classifyWalletApprovalError, approvalMessage, FIRST_WIN_NOTE, b58encode,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SumoBlocks = api;
})(typeof self !== "undefined" ? self : globalThis);
