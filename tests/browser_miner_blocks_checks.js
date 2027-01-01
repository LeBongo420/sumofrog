#!/usr/bin/env node
"use strict";
// Offline checks for block-history parsing, wallet history, token-account detection
// and wallet-approval error classification (docs/mine/blocks.js).
const fs = require("fs");
const path = require("path");
const B = require(path.join(__dirname, "..", "docs", "mine", "blocks.js"));

let passed = 0;
function ok(name, cond) {
  if (!cond) { console.error("FAIL " + name); process.exitCode = 1; throw new Error(name); }
  passed++;
  console.log("OK " + name);
}

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "devnet_block_history.json"), "utf8"));
const parsed = fixture.transactions.map((tx) => B.parseMinedTransaction(tx, tx.signature));
const blocks = B.mergeBlocks([], parsed.filter(Boolean));

ok("fixture has mined blocks and a non-mining transaction", parsed.filter(Boolean).length === 5 && parsed.some((b) => b === null));
ok("newest devnet block in the fixture is #80", blocks[0].block === "80");
ok("block #80 miner is the payout wallet from the event", blocks[0].miner === "J9mCR5YNyYzSz26fVVskRFY96URKStShrUt6c9j5CLgr");
ok("block reward is 20 SUMO", blocks[0].reward === "20000000000" && B.formatSumo(blocks[0].reward) === "20");
ok("blocks are ordered newest first", blocks.map((b) => b.block).join(",") === "80,79,78,77,76");
ok("failed transaction is ignored", B.parseMinedTransaction({ blockTime: 1, meta: { err: { InstructionError: [0, "x"] }, logMessages: fixture.transactions[0].meta.logMessages } }, "sig") === null);
ok("transaction without logs is ignored", B.parseMinedTransaction({ meta: { err: null } }, "sig") === null);
ok("other program data is not treated as a block", B.decodeBlockMined("QQ/sB7s/+sVQAAAAAAAAAEkWNwAAAAAAS36x5CUAAAAs+cWSlwAAAA==") === null);

const wallet = "FyqyVaUTEkb9r3yWQG52Dfiq8tKBU6fj2BEHNmmzKb3J";
const mine = B.blocksForWallet(blocks, wallet);
ok("wallet history keeps only that wallet's blocks", mine.length === 2 && mine.every((b) => b.miner === wallet));
ok("wallet history total is the sum of rewards", B.formatSumo(B.sumRewards(mine)) === "40");
ok("unknown wallet has no blocks", B.blocksForWallet(blocks, "11111111111111111111111111111111").length === 0);
ok("no wallet means no personal history", B.blocksForWallet(blocks, "").length === 0);

ok("missing token account is detected", B.tokenAccountState({ value: null }) === "missing");
ok("existing token account is detected", B.tokenAccountState({ value: { lamports: 1 } }) === "exists");
ok("unusable account reply is unknown", B.tokenAccountState(null) === "unknown" && B.tokenAccountState({}) === "unknown");

ok("rejection code 4001 is rejected", B.classifyWalletApprovalError({ code: 4001, message: "User rejected the request." }) === "rejected");
ok("rejection wording is rejected", B.classifyWalletApprovalError(new Error("User rejected the request.")) === "rejected");
ok("closed popup is closed", B.classifyWalletApprovalError(new Error("User closed the modal")) === "closed");
ok("dismissed popup is closed", B.classifyWalletApprovalError(new Error("Popup closed")) === "closed");
ok("timeout wording is timeout", B.classifyWalletApprovalError(new Error("Request timed out")) === "timeout");
ok("TimeoutError is timeout", B.classifyWalletApprovalError({ name: "TimeoutError", message: "The operation timed out" }) === "timeout");
ok("unrelated wallet error is not an approval cancel", B.classifyWalletApprovalError(new Error("Wallet exploded")) === null);
ok("RPC timeout is not a wallet approval cancel", B.classifyWalletApprovalError({ code: "RPC_TIMEOUT", message: "Devnet did not respond within 15 seconds." }) === null);

const tail = " so this block wasn't claimed. Nothing was sent. Still mining…";
ok("rejected message is specific", B.approvalMessage("rejected") === "You rejected the wallet approval," + tail);
ok("closed message is specific", B.approvalMessage("closed") === "The wallet approval was closed," + tail);
ok("timeout message is specific", B.approvalMessage("timeout") === "The wallet approval timed out," + tail);
ok("unclear cancel uses the combined message", B.approvalMessage(null) === "The wallet approval timed out (or was cancelled)," + tail);
ok("first-win note mentions the one-time deposit", /0\.00075 SOL/.test(B.FIRST_WIN_NOTE) && /stays in your own account/.test(B.FIRST_WIN_NOTE));

ok("time ago for a recent block", B.timeAgo(1000, 1000 * 1000 + 20 * 1000) === "just now");
ok("time ago in minutes", B.timeAgo(1000, (1000 + 5 * 60) * 1000) === "5 min ago");
ok("short address keeps both ends", B.shortAddress("J9mCR5YNyYzSz26fVVskRFY96URKStShrUt6c9j5CLgr") === "J9mC…CLgr");

const known = [
  ["4NsYNfKVJMEUEJ7db7VW6KVYtdKoGwSieBia3QikABUEULZeuMLLFd7GssozVDzkhGf9sYTLphHcpZ6mWB7LHHV2", "78", "Fk4G63K1UJkryUER1ZjvF2doi7YJ4uxuSqS63bsdFeUP"],
  ["4sm3vYK9buHxaYVP8Bx7v39wBV9wL8ZBrhHZgk7r1v4294eYiNhMsZTjvMEwBDnjZ5Bu8pz1iFydh1teRgimv1jM", "79", "A3jKQQTFMHxVTrRLa1mnC5PV1ZHJXKM3srfpiLtpuYVA"],
  ["4Xn9fmp5yq8ge7LToLJHsiauotQWpUWbPJkdRncA6Txk7K5ptEG91zFAQZ6CbTHE64G41AcV7ayfc8UeYSYDH8WL", "80", "J9mCR5YNyYzSz26fVVskRFY96URKStShrUt6c9j5CLgr"],
];
for (const [sig, block, miner] of known) {
  const tx = fixture.transactions.find((t) => t.signature === sig);
  const got = tx && B.parseMinedTransaction(tx, sig);
  ok("real transaction " + sig.slice(0, 8) + " is block #" + block, got && got.block === block && got.miner === miner);
}
ok("fixture records the corrected block numbers for every mined transaction",
  fixture.minedBlocks.length === 5 && fixture.minedBlocks.every((m) => blocks.some((b) => b.sig === m.signature && b.block === m.block && b.miner === m.miner)));

{
  const tx = fixture.transactions[0];
  const line = tx.meta.logMessages.find((l) => l.startsWith("Program data: ") && B.decodeBlockMined(l.slice(14)));
  const raw = Buffer.from(line.slice(14), "base64");
  raw.writeBigUInt64LE(1n, 8);
  ok("the first mined block is #0", B.decodeBlockMined(raw.toString("base64")).block === "0");
}

function fakeRpc(options = {}) {
  const txs = fixture.transactions;
  // Repeat the six recorded transactions under extra test signatures to exceed the feed limit.
  const all = [];
  for (let i = 0; i < 40; i++) {
    const t = txs[i % txs.length];
    all.push({ signature: i < txs.length ? t.signature : "extra-" + i, tx: t });
  }
  const calls = [];
  const events = [];
  const failures = Object.assign({}, options.failures || {});
  let active = 0;
  let maxActive = 0;
  async function rpc(method, params) {
    active++;
    maxActive = Math.max(maxActive, active);
    const id = method === "getTransaction" ? params[0] : method;
    calls.push({ method, params });
    events.push(method + ":" + id);
    try {
      await Promise.resolve();
      if (failures[id] > 0) {
        failures[id]--;
        throw new Error(options.error || method + ": HTTP 429 Too Many Requests");
      }
      if (method === "getSignaturesForAddress") {
        // Return more than requested to prove the loader itself enforces the limit.
        return (options.sigs || all.map((a) => ({ signature: a.signature, err: null, tx: a.tx })))
          .map((a) => ({ signature: a.signature, err: a.err || null }));
      }
      if (method === "getTransaction") {
        if (options.nullOnce && options.nullOnce[id]) { delete options.nullOnce[id]; return null; }
        const a = all.find((x) => x.signature === id);
        return a ? a.tx : null;
      }
      throw new Error("unexpected method " + method);
    } finally {
      active--;
    }
  }
  const waits = [];
  return {
    all, calls, events, waits, failures, rpc,
    sleep: async (ms) => { waits.push(ms); events.push("wait:" + ms); },
    maxActive: () => maxActive,
    txIds: () => calls.filter((c) => c.method === "getTransaction").map((c) => c.params[0]),
  };
}

(async () => {
  const T = B.FEED_TIMING;

  {
    const f = fakeRpc();
    const cache = {};
    const shown = [];
    await B.loadFeed({ rpc: f.rpc, sleep: f.sleep, config: "config", cache, initial: true,
      onUpdate: (b) => { if (b) f.events.push("show:" + b.sig); shown.push(b); } });
    ok("feed asks for only the latest 10 signatures", f.calls[0].method === "getSignaturesForAddress" && f.calls[0].params[1].limit === 10);
    ok("feed fetches at most the latest 10 transactions", f.txIds().length === 10 && f.txIds().join() === f.all.slice(0, 10).map((a) => a.signature).join());
    ok("feed requests never overlap", f.maxActive() === 1);
    ok("every feed request is preceded by a spacing delay on first load",
      f.events.filter((e, i) => /^(getSignaturesForAddress|getTransaction):/.test(e) && !(i > 0 && f.events[i - 1].startsWith("wait:"))).length === 0
      && f.waits.length === 11 && f.waits[0] === T.start && f.waits.slice(1).every((w) => w === T.spacing && w >= 500));
    const firstShow = f.events.findIndex((e) => e.startsWith("show:"));
    const secondTx = f.events.map((e, i) => e.startsWith("getTransaction:") ? i : -1).filter((i) => i >= 0)[1];
    ok("the first block is shown before the next transaction is fetched", firstShow >= 0 && firstShow < secondTx);

    f.calls.length = 0;
    f.waits.length = 0;
    await B.loadFeed({ rpc: f.rpc, sleep: f.sleep, config: "config", cache });
    ok("a cached refresh makes only one signature-list call and no transaction calls",
      f.calls.length === 1 && f.calls[0].method === "getSignaturesForAddress" && f.waits.length === 0);
  }

  {
    const ids = fixture.transactions.slice(0, 3).map((t) => t.signature);
    const f = fakeRpc({ failures: { getSignaturesForAddress: 1, [ids[1]]: 2 } });
    f.all.length = 3;
    const cache = {};
    const shown = [];
    await B.loadFeed({ rpc: f.rpc, sleep: f.sleep, config: "config", cache,
      onUpdate: (b) => { if (b) shown.push(b.block); } });
    ok("429 on the signature list is retried and later transactions load", shown.join() === "80,79,78");
    ok("429 retries only the missing transaction", f.txIds().join() === [ids[0], ids[1], ids[1], ids[1], ids[2]].join());
    const backoffs = f.waits.filter((w) => w >= T.backoff);
    ok("429 backoff doubles on repeated failures",
      backoffs.join() === [T.backoff, T.backoff, T.backoff * 2].join());
  }

  {
    const ids = fixture.transactions.slice(0, 3).map((t) => t.signature);
    const f = fakeRpc({ failures: { [ids[1]]: 100 } });
    f.all.length = 3;
    const cache = {};
    const shown = [];
    let error = null;
    try {
      await B.loadFeed({ rpc: f.rpc, sleep: f.sleep, config: "config", cache,
        onUpdate: (b) => { if (b) shown.push(b.block); } });
    } catch (e) { error = e; }
    ok("persistent 429 stops after a bounded number of retries", B.isRateLimited(error) && f.txIds().length === 1 + 1 + T.retries);
    ok("persistent 429 uses increasing backoff", f.waits.filter((w) => w >= T.backoff).join() === [2000, 4000, 8000].join());
    ok("rate-limited transaction is not cached and earlier blocks remain", shown.join() === "80" && !Object.prototype.hasOwnProperty.call(cache, ids[1]));
    f.failures[ids[1]] = 0;
    f.calls.length = 0;
    await B.loadFeed({ rpc: f.rpc, sleep: f.sleep, config: "config", cache });
    ok("later refresh fetches only transactions still missing", f.txIds().join() === [ids[1], ids[2]].join());
  }

  {
    const ids = fixture.transactions.slice(0, 3).map((t) => t.signature);
    const f = fakeRpc({
      sigs: [
        { signature: ids[0], err: { InstructionError: [0, "x"] } },
        { signature: ids[1] },
        { signature: ids[1] },
      ],
      nullOnce: { [ids[1]]: true },
    });
    const cache = {};
    await B.loadFeed({ rpc: f.rpc, sleep: f.sleep, config: "config", cache });
    ok("failed transactions are skipped and duplicate signatures fetched once", f.txIds().join() === ids[1] && cache[ids[0]] === null);
    ok("unavailable transaction is not cached", !Object.prototype.hasOwnProperty.call(cache, ids[1]));
    await B.loadFeed({ rpc: f.rpc, sleep: f.sleep, config: "config", cache });
    ok("unavailable transaction is fetched on the next refresh", f.txIds().length === 2 && cache[ids[1]] && cache[ids[1]].block === "79");
  }

  {
    const id = fixture.transactions[0].signature;
    const f = fakeRpc({ failures: { [id]: 1 }, error: "getTransaction: HTTP 500" });
    const cache = {};
    let error = null;
    try { await B.loadFeed({ rpc: f.rpc, sleep: f.sleep, config: "config", cache }); } catch (e) { error = e; }
    ok("other RPC errors are reported without rapid retries", error && /HTTP 500/.test(error.message) && f.txIds().length === 1);
  }



  // ---- Review 31 Dec: events must come from the SUMO program; fresh entries are validated ----
  {
    const SUMO = B.SUMO_PROGRAM_ID;
    const FAKE = "Fake111111111111111111111111111111111111111";
    const OTHER = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
    const real = fixture.transactions.find((t) => t.signature === known[2][0]);
    const dataLine = real.meta.logMessages.find((l) => l.startsWith("Program data: ") && B.decodeBlockMined(l.slice(14)));
    const fakeLine = (() => {
      const raw = Buffer.from(dataLine.slice(14), "base64");
      raw.writeBigUInt64LE(1000n, 8); // would show as block #999
      return "Program data: " + raw.toString("base64");
    })();
    const tx = (logs, err = null) => ({ blockTime: 1, meta: { err, logMessages: logs } });
    const sig = real.signature;

    ok("program id constant is the SUMO program", SUMO === "6h1PqXArg2Ap1CJdR1hXXWhqSrzkeboqi5cx1y44NvTW");
    ok("genuine SUMO event is still parsed as block #80", (B.parseMinedTransaction(real, sig) || {}).block === "80");
    ok("genuine SUMO event is parsed when the configured program id is passed",
      (B.parseMinedTransaction(real, sig, SUMO) || {}).block === "80");
    ok("genuine event is rejected if a different program id is configured", B.parseMinedTransaction(real, sig, FAKE) === null);

    ok("fake-program top-level event is ignored",
      B.parseMinedTransaction(tx(["Program " + FAKE + " invoke [1]", fakeLine, "Program " + FAKE + " success"]), sig) === null);
    ok("fake-program event via CPI inside another program is ignored",
      B.parseMinedTransaction(tx(["Program " + OTHER + " invoke [1]", "Program " + FAKE + " invoke [2]", fakeLine,
        "Program " + FAKE + " success", "Program " + OTHER + " success"]), sig) === null);
    ok("fake-program event before the real SUMO event does not replace it",
      (B.parseMinedTransaction(tx(["Program " + FAKE + " invoke [1]", fakeLine, "Program " + FAKE + " success",
        "Program " + SUMO + " invoke [1]", dataLine, "Program " + SUMO + " success"]), sig) || {}).block === "80");
    ok("fake event emitted by a CPI child while SUMO is running is ignored",
      B.parseMinedTransaction(tx(["Program " + SUMO + " invoke [1]", "Program " + FAKE + " invoke [2]", fakeLine,
        "Program " + FAKE + " success", "Program " + SUMO + " success"]), sig) === null);
    ok("event with no program on the stack is ignored", B.parseMinedTransaction(tx([dataLine]), sig) === null);
    ok("event after SUMO finished is ignored",
      B.parseMinedTransaction(tx(["Program " + SUMO + " invoke [1]", "Program " + SUMO + " success", dataLine]), sig) === null);
    ok("program text inside a program log cannot fake an invoke",
      B.parseMinedTransaction(tx(["Program " + FAKE + " invoke [1]", "Program log: Program " + SUMO + " invoke [2]", fakeLine,
        "Program " + FAKE + " success"]), sig) === null);

    // SUMO invoked via CPI by another program: depths shift by one, event still counts.
    const cpiLogs = ["Program " + OTHER + " invoke [1]"];
    for (const l of real.meta.logMessages) {
      const m = /^Program (\S+) invoke \[(\d+)\]$/.exec(l);
      cpiLogs.push(m ? "Program " + m[1] + " invoke [" + (Number(m[2]) + 1) + "]" : l);
    }
    cpiLogs.push("Program " + OTHER + " success");
    ok("genuine SUMO event is parsed when SUMO is invoked via CPI",
      cpiLogs.includes("Program " + SUMO + " invoke [2]") && (B.parseMinedTransaction(tx(cpiLogs), sig) || {}).block === "80");

    ok("failed transaction with a genuine SUMO event is ignored",
      B.parseMinedTransaction(tx(real.meta.logMessages, { InstructionError: [0, "x"] }), sig) === null);
    ok("failed transaction with a fake event is ignored",
      B.parseMinedTransaction(tx(["Program " + FAKE + " invoke [1]", fakeLine, "Program " + FAKE + " failed: custom error"]), sig, SUMO) === null);
    ok("truncated logs are not trusted",
      B.parseMinedTransaction(tx(real.meta.logMessages.concat(["Log truncated"])), sig) === null);
    ok("logs whose invoke stack does not add up are not trusted",
      B.parseMinedTransaction(tx(["Program " + SUMO + " invoke [1]", dataLine, "Program " + FAKE + " success"]), sig) === null
      && B.parseMinedTransaction(tx(["Program " + SUMO + " invoke [2]", dataLine]), sig) === null);

    // Fresh-entry validation
    const good = B.parseMinedTransaction(real, sig);
    ok("a genuine fresh entry passes validation", B.validFeedBlock(good) && good.sig === sig);
    ok("signature decodes to 64 bytes and miner to 32 bytes", B.b58decode(sig).length === 64 && B.b58decode(good.miner).length === 32);
    ok("bad signature strings fail validation",
      !B.validFeedBlock(Object.assign({}, good, { sig: "bad/../<script>" }))
      && !B.validFeedBlock(Object.assign({}, good, { sig: "2".repeat(70) }))
      && !B.validFeedBlock(Object.assign({}, good, { sig: good.miner }))
      && !B.validFeedBlock(Object.assign({}, good, { sig: "" })));

    const loadOne = async (signature) => {
      const cache = {};
      const shown = [];
      const f = fakeRpc({ sigs: [{ signature }] });
      f.all.push({ signature, tx: real });
      await B.loadFeed({ rpc: f.rpc, sleep: f.sleep, config: "config", cache, programId: SUMO,
        onUpdate: (b) => { if (b) shown.push(b); } });
      return { cache, shown };
    };
    const okLoad = await loadOne(sig);
    ok("feed keeps a valid fresh entry", okLoad.shown.length === 1 && okLoad.shown[0].block === "80");
    for (const bad of ["bad/../<script>", "2".repeat(70), good.miner]) {
      const r = await loadOne(bad);
      ok("feed drops a fresh entry whose signature is invalid (" + bad.slice(0, 16) + ")",
        r.shown.length === 0 && r.cache[bad] === null);
    }
    {
      const cache = {};
      const shown = [];
      const f = fakeRpc({ sigs: [{ signature: sig }] });
      f.all.unshift({ signature: sig, tx: tx(["Program " + FAKE + " invoke [1]", fakeLine, "Program " + FAKE + " success"]) });
      await B.loadFeed({ rpc: f.rpc, sleep: f.sleep, config: "config", cache, programId: SUMO,
        onUpdate: (b) => { if (b) shown.push(b); } });
      ok("feed does not show a fake-program block and remembers it as not a block", shown.length === 0 && cache[sig] === null);
    }
  }

  console.log("block history checks: " + passed + " passed");
})().catch((e) => { console.error(e); process.exit(1); });
