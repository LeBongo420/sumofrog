#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.join(__dirname, "..");
const MINE = path.join(ROOT, "docs", "mine");
const sha = require(path.join(MINE, "sha256.js"));
global.sha256 = sha.sha256;
Object.assign(global, sha);
const S = require(path.join(MINE, "solana.js"));
function hex(u8) { return Buffer.from(u8).toString("hex"); }
function fromHex(h) { return Uint8Array.from(Buffer.from(h, "hex")); }
(async () => {
  const golden = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "vectors", "golden.json"), "utf8"));
  for (const v of golden.work_value) {
    if (sha.workValue(fromHex(v.hash)).toString() !== v.expected) throw new Error("work_value");
  }
  console.log("OK work_value golden vectors");
  for (const v of golden.pow_hash) {
    const h = sha.powHash(fromHex(v.challenge), fromHex(v.miner), BigInt(v["n"+"o"+"n"+"ce"]));
    if (hex(h) !== v.hash) throw new Error("pow_hash");
    const prefix = new Uint8Array(64);
    prefix.set(fromHex(v.challenge)); prefix.set(fromHex(v.miner), 32);
    if (hex(sha.sha256FinishGuess(sha.sha256Prefix64(prefix), BigInt(v["n"+"o"+"n"+"ce"]))) !== v.hash) throw new Error("prefix");
  }
  console.log("OK pow_hash golden + prefix path");
  for (let i = 0; i < 8; i++) {
    const ch = crypto.randomBytes(32), pk = crypto.randomBytes(32);
    const guess = BigInt(crypto.randomBytes(8).readBigUInt64LE());
    const pre = Buffer.concat([ch, pk, Buffer.alloc(8)]);
    pre.writeBigUInt64LE(guess, 64);
    if (hex(sha.powHash(ch, pk, guess)) !== crypto.createHash("sha256").update(pre).digest("hex")) throw new Error("crypto");
  }
  console.log("OK pow_hash vs node crypto");
  const prog = "6h1PqXArg2Ap1CJdR1hXXWhqSrzkeboqi5cx1y44NvTW";
  const cfg = S.findProgramAddress([new TextEncoder().encode("config")], prog);
  const mint = S.findProgramAddress([new TextEncoder().encode("mint")], prog);
  if (cfg.addressStr !== "AjCSGvVNV2FcDxGjMQbc2QEuJMx144XpuivkDX4e4Pad") throw new Error("cfg");
  if (mint.addressStr !== "7VNZhAWFCKjrZVKcbU2sXxT5mNAbzYh8qmtD7HfePabR") throw new Error("mint");
  console.log("OK config/mint PDAs");
  const v = JSON.parse(fs.readFileSync("/tmp/sumo_tx2.json", "utf8"));
  const fee = await S.keypairFromSecret(Buffer.from(v.seed_hex, "hex"));
  if (S.b58encode(fee.publicKey) !== v.fee_pubkey) throw new Error("fee");
  const built = await S.buildMineToTx({
    programId: v.program, feePayer: fee.publicKey, feeSecret: fee.secretKey,
    payout: v.payout, config: v.config, mint: v.mint, payoutAta: v.ata,
    challenge: Buffer.from(v.challenge, "hex"), guess: v.guess, recentBlockhash: v.blockhash,
  });
  if (!Buffer.from(built.message).equals(Buffer.from(v.msg_hex, "hex"))) throw new Error("msg");
  if (!Buffer.from(built.bytes).equals(Buffer.from(v.tx_hex, "hex"))) throw new Error("tx");
  if (!(await S.verify(built.message, built.bytes.slice(1, 65), fee.publicKey))) throw new Error("sig");
  console.log("OK mine_to tx bytes + Ed25519 signature vs solders");
  const settings = { program_id: prog, config: cfg.addressStr, mint: mint.addressStr };
  const feeStr = S.b58encode(fee.publicKey);
  const reject = (label, text) => { if (S.validatePayoutAddress(text, settings, feeStr).ok) throw new Error("reject " + label); };
  reject("seed", "one two three four five six seven eight nine ten eleven twelve");
  reject("json", "[1,2,3]"); reject("long", "a".repeat(64));
  reject("system", S.SYSTEM_PROGRAM); reject("program", prog);
  reject("config", cfg.addressStr); reject("mint", mint.addressStr); reject("fee", feeStr);
  const ata = S.associatedTokenAddress("8cqARCZNuV88arQ76NmLeb1QBFxoiGqD3YAWFmdw3eDu", mint.address);
  reject("ata", ata.addressStr);
  if (!S.validatePayoutAddress("8cqARCZNuV88arQ76NmLeb1QBFxoiGqD3YAWFmdw3eDu", settings, feeStr).ok) throw new Error("accept");
  console.log("OK payout validator rejects bad / accepts good");
  if (!S.validateRpcUrl("https://api.devnet.solana.com").ok) throw new Error("rpc");
  if (S.validateRpcUrl("http://evil.com").ok) throw new Error("evil");
  console.log("OK rpc url validator");
  const ix = S.buildMineToIx(v.program, fee.publicKey, v.payout, v.config, v.mint, v.ata, Buffer.from(v.challenge,"hex"), v.guess);
  if (!Buffer.from(ix.data.slice(0,8)).equals(Buffer.from([190,115,82,206,226,21,147,187]))) throw new Error("disc");
  console.log("OK mine_to instruction discriminator + layout");

  // ---- review fixes (28 Dec 2026) ----
  reject("token-2022", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
  for (const k of S.KNOWN_PROGRAM_IDS) reject("known program " + k, k);
  if (!S.validatePayoutAddress("8cqARCZNuV88arQ76NmLeb1QBFxoiGqD3YAWFmdw3eDu", settings, feeStr).ok) throw new Error("accept after blocklist");
  console.log("OK payout validator rejects Token-2022 and other well-known program ids");

  if (S.DEVNET_GENESIS_HASH !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error("devnet genesis constant");
  const realFetch = global.fetch;
  const seen = [];
  let answer = null;
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    seen.push({ url, method: body.method });
    if (answer instanceof Error) throw answer;
    return { ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, result: answer }) };
  };
  const rejects = async (label, fn) => {
    let threw = false;
    try { await fn(); } catch (e) { threw = true; }
    if (!threw) throw new Error("expected rejection: " + label);
  };
  try {
    answer = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
    const good = await S.verifyDevnetRpc("https://api.devnet.solana.com");
    if (!good.ok || seen[seen.length - 1].method !== "getGenesisHash") throw new Error("devnet genesis accepted");
    const local = await S.verifyDevnetRpc("http://127.0.0.1:8899");
    if (!local.ok) throw new Error("local devnet accepted");
    answer = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d"; // mainnet-beta genesis
    await rejects("mainnet genesis", () => S.verifyDevnetRpc("https://api.mainnet-beta.solana.com"));
    answer = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY"; // testnet genesis
    await rejects("testnet genesis", () => S.verifyDevnetRpc("https://api.testnet.solana.com"));
    answer = null;
    await rejects("missing genesis", () => S.verifyDevnetRpc("https://api.devnet.solana.com"));
    answer = new Error("network down");
    await rejects("rpc error", () => S.verifyDevnetRpc("https://api.devnet.solana.com"));
    const before = seen.length;
    await rejects("bad url scheme", () => S.verifyDevnetRpc("http://evil.example"));
    if (seen.length !== before) throw new Error("bad url should not be fetched");
  } finally {
    global.fetch = realFetch;
  }
  console.log("OK verifyDevnetRpc accepts devnet genesis and rejects mainnet/testnet/missing/error");

  const mineJs = fs.readFileSync(path.join(MINE, "mine.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "docs", "index.html"), "utf8");
  const bare = mineJs.split("\n").filter((l) => /localStorage\.(get|set|remove)Item/.test(l) && !/window\.localStorage\./.test(l));
  if (bare.length) throw new Error("unwrapped localStorage: " + bare.join(" | "));
  for (const h of ["storageGet", "storageSet", "storageRemove"]) {
    const i = mineJs.indexOf("function " + h + "(");
    if (i < 0) throw new Error("missing " + h);
    const body = mineJs.slice(i, mineJs.indexOf("\n  }", i));
    if (!/try \{/.test(body) || !/catch/.test(body)) throw new Error(h + " not wrapped in try/catch");
  }
  if (!/const storedRpc = storageGet\(LS_RPC\)/.test(mineJs) || !/let payout = storageGet\(LS_PAYOUT\)/.test(mineJs)) {
    throw new Error("top-level storage reads not using safe helpers");
  }
  console.log("OK localStorage reads/writes go through safe try/catch helpers");

  if (!/if \(payout\) \{\s*\/\/ Re-validate a payout restored from storage[\s\S]{0,300}validatePayoutAddress\(payout, settings/.test(mineJs)) {
    throw new Error("restored payout not re-validated on load");
  }
  if (!/validatePayoutAddress\(payout, settings, feeAddrStr\(\)\)/.test(mineJs)) throw new Error("restored payout not re-checked against fee wallet");
  console.log("OK payout restored from localStorage is re-validated on load");

  if (/a\.rel = "noopener";/.test(mineJs) || !/a\.rel = "noopener noreferrer";/.test(mineJs)) throw new Error("explorer rel");
  if (!/window\.open\(FAUCET, "_blank", "noopener,noreferrer"\)/.test(mineJs)) throw new Error("faucet rel");
  for (const m of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) {
    if (!/rel="noopener noreferrer"/.test(m[0])) throw new Error("html new-tab link: " + m[0]);
  }
  console.log("OK explorer and faucet links use noopener noreferrer");

  const sweep = mineJs.slice(mineJs.indexOf("async function sweepSol()"), mineJs.indexOf("async function forgetFeeWallet()"));
  if (!/requireDevnet\("Sweep"\)/.test(sweep)) throw new Error("sweep missing devnet check");
  if (sweep.indexOf("requireDevnet") > sweep.indexOf("sendTransaction")) throw new Error("sweep devnet check after send");
  if (!/Submitted, waiting for confirmation/.test(sweep) || !/await waitForConfirmation\(sig\)/.test(sweep)) throw new Error("sweep confirmation");
  if (!/SWEEP", "Confirmed /.test(sweep) || /"Sent /.test(sweep)) throw new Error("sweep confirmed log");
  if (sweep.indexOf("Submitted, waiting") > sweep.indexOf("waitForConfirmation(sig)")) throw new Error("sweep log order");
  console.log("OK sweep checks devnet first and waits for on-chain confirmation");

  const start = mineJs.slice(mineJs.indexOf('el.btnStart.addEventListener'), mineJs.indexOf('el.btnStop.addEventListener'));
  if (!/requireDevnet\("Mining"\)/.test(start) || start.indexOf("requireDevnet") > start.indexOf("startWorkers()")) throw new Error("start devnet check");
  const save = mineJs.slice(mineJs.indexOf('el.btnRpcSave.addEventListener'), mineJs.indexOf('el.btnBench.addEventListener'));
  if (!/await S\.verifyDevnetRpc\(r\.url\)/.test(save) || save.indexOf("verifyDevnetRpc") > save.indexOf("storageSet(LS_RPC")) throw new Error("save devnet check");
  if (!/S\.verifyDevnetRpc\(rpcUrl\)/.test(mineJs.slice(mineJs.indexOf("// boot")))) throw new Error("stored rpc re-checked on boot");
  console.log("OK mining start, RPC save and stored RPC on load all verify the devnet genesis hash");

  const refresh = mineJs.slice(mineJs.indexOf("async function refreshBalances()"), mineJs.indexOf("async function loadChain("));
  if (/if \(!feeKp \|\| !payout\) return/.test(refresh) || !/if \(!feeKp\) return null;/.test(refresh)) throw new Error("refresh skips without payout");
  if (refresh.indexOf('"getBalance"') > refresh.indexOf("if (!payout)")) throw new Error("fee balance after payout check");
  const forget = mineJs.slice(mineJs.indexOf("async function forgetFeeWallet()"), mineJs.indexOf("// ---- UI wiring ----"));
  if (!/lamports = await refreshBalances\(\)/.test(forget) || !/lamports === null \|\| lamports > 0/.test(forget) || !/may be lost/.test(forget)) {
    throw new Error("forget warning");
  }
  console.log("OK fee balance refreshes without a payout and Forget warns when balance > 0 or unknown");

  // Connected-wallet flow: the unsigned mine_to transaction, once signed by the test key, must match solders byte for byte.
  {
    const { spawnSync } = require("child_process");
    const py = spawnSync("python3", [path.join(ROOT, "tests", "browser_miner_unsigned_solders.py"), "/tmp/sumo_tx2.json"], { encoding: "utf8" });
    if (py.status !== 0) throw new Error("solders helper failed: " + (py.stderr || py.stdout));
    const ref = JSON.parse(py.stdout);
    const vec = ref.vector;
    const fee = await S.keypairFromSecret(Buffer.from(vec.seed_hex, "hex"));
    const cases = [
      ["separate payout", ref.separate_payout, vec.payout, vec.ata],
      ["connected wallet pays and receives", ref.wallet_pays_and_receives, ref.wallet_pays_and_receives.payout, ref.wallet_pays_and_receives.ata],
    ];
    for (const [label, want, payout, ata] of cases) {
      const u = S.buildUnsignedMineToTx({
        programId: vec.program, feePayer: want.fee_payer, payout, config: vec.config, mint: vec.mint, payoutAta: ata,
        challenge: Buffer.from(vec.challenge, "hex"), guess: vec.guess, recentBlockhash: vec.blockhash,
      });
      if (hex(u.bytes) !== want.unsigned_hex) throw new Error(label + ": unsigned bytes differ from solders");
      if (hex(u.message) !== want.message_hex) throw new Error(label + ": message differs from solders");
      const parts = S.splitTransaction(u.bytes);
      if (parts.signatures.length !== want.num_required_signatures || !parts.signatures[0].every((b) => b === 0)) {
        throw new Error(label + ": unsigned slot not empty");
      }
      if (want.fee_payer_slot !== 0) throw new Error(label + ": solders fee payer not in slot 0");
      // Sign the message with the test key, as the connected wallet would, and put it in slot 0.
      const sig = await S.sign(u.message, fee.secretKey);
      const signed = new Uint8Array(u.bytes);
      signed.set(sig, 1);
      if (hex(signed) !== want.signed_hex) throw new Error(label + ": signed bytes differ from solders");
      if (hex(sig) !== want.signature_hex) throw new Error(label + ": signature differs from solders");
      const checked = await S.checkWalletSignedTx(u.bytes, signed, want.fee_payer);
      if (!checked.ok || hex(checked.bytes) !== want.signed_hex) throw new Error(label + ": checkWalletSignedTx refused a good signature: " + checked.error);
      const changed = new Uint8Array(signed); changed[changed.length - 1] ^= 1;
      if ((await S.checkWalletSignedTx(u.bytes, changed, want.fee_payer)).ok) throw new Error(label + ": changed message accepted");
      if ((await S.checkWalletSignedTx(u.bytes, u.bytes, want.fee_payer)).ok) throw new Error(label + ": unsigned reply accepted");
      const badSig = new Uint8Array(signed); badSig[10] ^= 1;
      if ((await S.checkWalletSignedTx(u.bytes, badSig, want.fee_payer)).ok) throw new Error(label + ": bad signature accepted");
      const other = vec.payout === want.fee_payer ? vec.ata : vec.payout;
      if ((await S.checkWalletSignedTx(u.bytes, signed, other)).ok) throw new Error(label + ": wrong fee payer accepted");
      console.log("OK unsigned mine_to (" + label + ") matches solders unsigned bytes; signed by test key matches solders signed bytes and slot 0");
    }
    // The stored vector is the plain mine_to transaction (checked above against buildMineToTx). The connected-wallet
    // transaction now starts with SetComputeUnitLimit and SetComputeUnitPrice, so it must differ from that vector.
    if (ref.separate_payout.signed_hex === vec.tx_hex) throw new Error("connected-wallet tx lacks the ComputeBudget instructions");
    console.log("OK connected-wallet solders reference carries the ComputeBudget instructions, unlike the plain stored vector");
  }

  if (!/href="app\.css"/.test(html) || !/class="app"/.test(html) || !/id="mine-title"/.test(html) || !/id="btn-settings"/.test(html) || /noindex/i.test(html)) {
    throw new Error("option B app shell");
  }
  console.log("OK mine page uses the Option B app shell layout");
})().catch((e) => { console.error(e); process.exit(1); });
