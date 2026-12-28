#!/usr/bin/env node
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..");
const MINE = path.join(ROOT, "docs", "mine");
const sha = require(path.join(MINE, "sha256.js"));
global.sha256 = sha.sha256;
const S = require(path.join(MINE, "solana.js"));
const SUMO = {
  program_id: "6h1PqXArg2Ap1CJdR1hXXWhqSrzkeboqi5cx1y44NvTW",
  config: "AjCSGvVNV2FcDxGjMQbc2QEuJMx144XpuivkDX4e4Pad",
  mint: "7VNZhAWFCKjrZVKcbU2sXxT5mNAbzYh8qmtD7HfePabR",
  devnet_rpc: "https://api.devnet.solana.com",
};
(async () => {
  const info = await S.rpc(SUMO.devnet_rpc, "getAccountInfo", [SUMO.config, { encoding: "base64", commitment: "confirmed" }]);
  if (!info.value) throw new Error("config missing");
  const cfg = S.decodeConfig(S.b64decode(info.value.data[0]));
  if (cfg.mint !== SUMO.mint) throw new Error("mint mismatch");
  if (!(cfg.challenge instanceof Uint8Array) || cfg.challenge.length !== 32) throw new Error("challenge");
  console.log("OK live config decode blocks=" + cfg.blocksMined + " bits=" + cfg.difficultyBits.toFixed(1));
  const fee = await S.generateKeypair();
  const payout = await S.generateKeypair();
  const ata = S.associatedTokenAddress(payout.publicKey, SUMO.mint);
  const bh = await S.rpc(SUMO.devnet_rpc, "getLatestBlockhash", [{ commitment: "confirmed" }]);
  const built = await S.buildMineToTx({
    programId: SUMO.program_id, feePayer: fee.publicKey, feeSecret: fee.secretKey,
    payout: S.b58encode(payout.publicKey), config: SUMO.config, mint: SUMO.mint,
    payoutAta: ata.addressStr, challenge: cfg.challenge, guess: 1, recentBlockhash: bh.value.blockhash,
  });
  const sim = await S.rpc(SUMO.devnet_rpc, "simulateTransaction", [
    built.base64, { encoding: "base64", commitment: "confirmed", sigVerify: false, replaceRecentBlockhash: true },
  ]);
  const logs = ((sim.value && sim.value.logs) || []).join("\n");
  if (/invalid instruction data|Failed to serialize/i.test(logs)) throw new Error("bad ix: " + logs.slice(0, 400));
  console.log("OK live simulateTransaction accepted encoding err=" + JSON.stringify(sim.value && sim.value.err));
})().catch((e) => { console.error(e); process.exit(1); });
