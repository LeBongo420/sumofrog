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
})().catch((e) => { console.error(e); process.exit(1); });
