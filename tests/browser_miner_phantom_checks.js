// Checks for the connected-wallet win transaction and the wallet-returned transaction check.
// Uses the real Phantom capture from 31 Dec 2026 (tests/fixtures/phantom_compute_budget_capture.json).
// Offline for the check tests; the devnet simulation at the end is skipped if devnet can't be reached.
const fs = require("fs");
const path = require("path");
const S = require("../docs/mine/solana.js");

const ROOT = path.join(__dirname, "..");
const SUMO = { program_id: "6h1PqXArg2Ap1CJdR1hXXWhqSrzkeboqi5cx1y44NvTW", config: "AjCSGvVNV2FcDxGjMQbc2QEuJMx144XpuivkDX4e4Pad", mint: "7VNZhAWFCKjrZVKcbU2sXxT5mNAbzYh8qmtD7HfePabR" };
const CB = S.COMPUTE_BUDGET_PROGRAM;
const LH = S.LIGHTHOUSE_PROGRAM;
let passed = 0;
function ok(name, cond) {
  if (!cond) { console.error("FAIL " + name); process.exit(1); }
  passed++;
  console.log("OK " + name);
}
const hex = (b) => Buffer.from(b).toString("hex");

// ---- minimal legacy message decoder / encoder for crafting test transactions ----
function rc(b, o) { let v = 0, s = 0; for (let i = 0; i < 3; i++) { const x = b[o++]; v |= (x & 0x7f) << s; if ((x & 0x80) === 0) return { value: v, next: o }; s += 7; } throw new Error("compact"); }
function decode(txBytes) {
  const b = Uint8Array.from(txBytes);
  const c = rc(b, 0);
  let o = c.next;
  const sigs = [];
  for (let i = 0; i < c.value; i++) { sigs.push(b.slice(o, o + 64)); o += 64; }
  const m = b.slice(o);
  let p = 0;
  const header = [m[0], m[1], m[2]]; p = 3;
  const n = rc(m, p); p = n.next;
  const keys = [];
  for (let i = 0; i < n.value; i++) { keys.push(S.b58encode(m.slice(p, p + 32))); p += 32; }
  const blockhash = S.b58encode(m.slice(p, p + 32)); p += 32;
  const ic = rc(m, p); p = ic.next;
  const ixs = [];
  for (let i = 0; i < ic.value; i++) {
    const pi = m[p++];
    const ac = rc(m, p); p = ac.next;
    const acc = Array.from(m.slice(p, p + ac.value)); p += ac.value;
    const dl = rc(m, p); p = dl.next;
    const data = m.slice(p, p + dl.value); p += dl.value;
    ixs.push({ programId: keys[pi], keys: acc.map((k) => ({ pubkey: keys[k] })), data, _acc: acc });
  }
  // flags
  const N = keys.length;
  const flags = keys.map((k, i) => {
    const signer = i < header[0];
    const writable = signer ? i < header[0] - header[1] : i < N - header[2];
    return { signer, writable };
  });
  ixs.forEach((ix) => { ix.keys = ix._acc.map((k) => ({ pubkey: keys[k], isSigner: flags[k].signer, isWritable: flags[k].writable })); delete ix._acc; });
  return { sigs, header, keys, flags, blockhash, ixs };
}
function encode(t, signer) {
  // signer: optional {pubkey, flags override list}
  const built = S.buildMessage(t.payer, (t.extraAccounts || []), t.ixs, t.blockhash);
  const n = built.numRequiredSignatures;
  return { message: built.message, n, keys: built.accountKeys };
}
async function signedTx(message, n, kp) {
  const sig = kp ? await S.sign(message, kp.secretKey) : new Uint8Array(64);
  return S.concatBytes([S.compactU16(n), sig, message]);
}

(async () => {
  const cap = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "phantom_compute_budget_capture.json"), "utf8"));
  const wallet = cap.walletAddress;
  const orig = S.b64decode(cap.original.base64);
  const ret = S.b64decode(cap.returned.base64);

  // 1. Real capture: Phantom prepended ComputeBudget price + limit. Must now be accepted.
  const r1 = await S.checkWalletSignedTx(orig, ret, wallet);
  ok("real Phantom capture (ComputeBudget price 375000 + limit 200000 prepended) is accepted", r1.ok === true);
  ok("real Phantom capture: the returned transaction is what would be submitted", r1.ok && r1.base64 === cap.returned.base64);
  const dRet = decode(ret);
  ok("real Phantom capture: returned tx has 3 instructions, mine_to last",
    dRet.ixs.length === 3 && dRet.ixs[2].programId === SUMO.program_id);

  // 2. New builder: ComputeBudget limit + price before mine_to.
  const kp = await S.generateKeypair();
  const payer = S.b58encode(kp.publicKey);
  const ata = S.associatedTokenAddress(payer, SUMO.mint).addressStr;
  const challenge = S.b58decode(cap.challenge);
  const guess = 2218646736580956643n;
  const u = S.buildUnsignedMineToTx({ programId: SUMO.program_id, feePayer: payer, payout: payer, config: SUMO.config,
    mint: SUMO.mint, payoutAta: ata, challenge, guess, recentBlockhash: cap.recentBlockhash });
  const dU = decode(u.bytes);
  ok("new builder: 3 instructions", dU.ixs.length === 3);
  ok("new builder: SetComputeUnitLimit " + S.WIN_COMPUTE_UNIT_LIMIT + " first",
    dU.ixs[0].programId === CB && dU.ixs[0].data.length === 5 && dU.ixs[0].data[0] === 2
    && new DataView(dU.ixs[0].data.buffer, dU.ixs[0].data.byteOffset).getUint32(1, true) === S.WIN_COMPUTE_UNIT_LIMIT);
  ok("new builder: SetComputeUnitPrice " + S.WIN_COMPUTE_UNIT_PRICE + " second",
    dU.ixs[1].programId === CB && dU.ixs[1].data.length === 9 && dU.ixs[1].data[0] === 3
    && new DataView(dU.ixs[1].data.buffer, dU.ixs[1].data.byteOffset).getBigUint64(1, true) === S.WIN_COMPUTE_UNIT_PRICE);
  ok("new builder: mine_to third with the guess #",
    dU.ixs[2].programId === SUMO.program_id && hex(dU.ixs[2].data.slice(0, 8)) === hex(S.MINE_TO_DISC)
    && new DataView(dU.ixs[2].data.buffer, dU.ixs[2].data.byteOffset).getBigUint64(40, true) === guess);
  ok("new builder: fee payer is the wallet, one required signature", dU.keys[0] === payer && dU.header[0] === 1);
  ok("ComputeBudget program is a read-only non-signer account",
    dU.keys.indexOf(CB) > 0 && !dU.flags[dU.keys.indexOf(CB)].writable && !dU.flags[dU.keys.indexOf(CB)].signer);

  const base = { payer, blockhash: cap.recentBlockhash, ixs: dU.ixs.map((ix) => ({ programId: ix.programId, keys: ix.keys.map((k) => ({ ...k })), data: ix.data })) };
  const unchanged = encode(base);
  const signedSame = await signedTx(unchanged.message, unchanged.n, kp);
  const r2 = await S.checkWalletSignedTx(u.bytes, signedSame, payer);
  ok("wallet returns the transaction unchanged and signed: accepted", r2.ok === true);
  ok("unchanged: submitted bytes are the signed transaction", r2.ok && hex(r2.bytes) === hex(signedSame));

  async function variant(mutate) {
    const t = { payer, blockhash: cap.recentBlockhash, ixs: base.ixs.map((ix) => ({ programId: ix.programId, keys: ix.keys.map((k) => ({ ...k })), data: Uint8Array.from(ix.data) })), extraAccounts: [] };
    const signerKp = mutate(t) || kp;
    const e = encode(t);
    return { tx: await signedTx(e.message, e.n, signerKp === "unsigned" ? null : signerKp), keys: e.keys };
  }
  const lh = (tag, accounts) => ({ programId: LH, keys: (accounts || []).map((a) => ({ pubkey: a, isSigner: false, isWritable: false })), data: new Uint8Array([tag, 0, 0]) });
  const cbPrice = (price) => { const d = new Uint8Array(9); d[0] = 3; new DataView(d.buffer).setBigUint64(1, BigInt(price), true); return { programId: CB, keys: [], data: d }; };

  // Accepted additions
  {
    const v = await variant((t) => { t.ixs.push(lh(6, [t.payer])); });
    const r = await S.checkWalletSignedTx(u.bytes, v.tx, payer);
    ok("added Lighthouse assertion (tag 6) is accepted", r.ok === true);
    ok("added Lighthouse assertion: the returned transaction is submitted", r.ok && hex(r.bytes) === hex(v.tx));
  }
  {
    const v = await variant((t) => { t.ixs.push(lh(2, [t.payer]), lh(17, [])); });
    ok("added Lighthouse assertions (tags 2 and 17) are accepted", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === true);
  }

  // Rejections
  {
    const v = await variant((t) => { t.ixs[2].data[47] ^= 1; });
    const r = await S.checkWalletSignedTx(u.bytes, v.tx, payer);
    ok("changed mine_to data is rejected", r.ok === false && /changed the transaction/.test(r.error));
  }
  {
    const v = await variant((t) => { t.ixs[2].keys[4] = { ...t.ixs[2].keys[4], pubkey: t.ixs[2].keys[3].pubkey }; });
    const r = await S.checkWalletSignedTx(u.bytes, v.tx, payer);
    ok("changed mine_to accounts are rejected", r.ok === false);
  }
  {
    const v = await variant((t) => { t.ixs.push({ programId: SUMO.program_id, keys: t.ixs[2].keys.map((k) => ({ ...k })), data: Uint8Array.from(t.ixs[2].data) }); });
    ok("a second mine_to is rejected", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === false);
  }
  {
    const dest = S.b58encode((await S.generateKeypair()).publicKey);
    const v = await variant((t) => { t.ixs.push(S.buildSystemTransferIx(t.payer, dest, 1000000n)); });
    const r = await S.checkWalletSignedTx(u.bytes, v.tx, payer);
    ok("an extra SOL transfer is rejected", r.ok === false && /changed the transaction/.test(r.error));
  }
  {
    const v = await variant((t) => { t.ixs.push(lh(0, [t.payer])); });
    ok("Lighthouse MemoryWrite (tag 0) is rejected", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === false);
  }
  {
    const v = await variant((t) => { t.ixs.push(lh(1, [t.payer])); });
    ok("Lighthouse MemoryClose (tag 1) is rejected", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === false);
  }
  {
    const v = await variant((t) => { t.ixs.push(lh(18, [t.payer])); });
    ok("Lighthouse tag 18 is rejected", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === false);
  }
  // Fee cap. Our own price instruction must stay unchanged, so a wallet can only add a price to a
  // transaction that has none (the old builder, as in the real capture). Build that old form with a test key.
  {
    const oldMine = S.buildMineToIx(SUMO.program_id, payer, payer, SUMO.config, SUMO.mint, ata, challenge, guess);
    const oldMsg = S.buildMessage(payer, oldMine.keys, [oldMine], cap.recentBlockhash);
    const oldUnsigned = S.concatBytes([S.compactU16(1), new Uint8Array(64), oldMsg.message]);
    const cbLimit = (n) => { const d = new Uint8Array(5); d[0] = 2; new DataView(d.buffer).setUint32(1, n, true); return { programId: CB, keys: [], data: d }; };
    const withPrice = async (price, limit) => {
      const ixs = [cbPrice(price)];
      if (limit !== null) ixs.unshift(cbLimit(limit));
      ixs.push(oldMine);
      const m = S.buildMessage(payer, oldMine.keys, ixs, cap.recentBlockhash);
      return signedTx(m.message, m.numRequiredSignatures, kp);
    };
    const phantomLike = await withPrice(375000n, 200000);
    ok("old-style transaction plus Phantom's price 375000 and limit 200000 (fee 80,000 lamports) is accepted",
      (await S.checkWalletSignedTx(oldUnsigned, phantomLike, payer)).ok === true);
    const huge = await withPrice(1000000000n, 200000);
    const rh = await S.checkWalletSignedTx(oldUnsigned, huge, payer);
    ok("a huge priority fee is rejected", rh.ok === false && /0\.001 SOL/.test(rh.error));
    ok("priority fee bringing the total to exactly 0.001 SOL is accepted",
      (await S.checkWalletSignedTx(oldUnsigned, await withPrice(4975000n, 200000), payer)).ok === true);
    ok("priority fee bringing the total just above 0.001 SOL is rejected",
      (await S.checkWalletSignedTx(oldUnsigned, await withPrice(4975010n, 200000), payer)).ok === false);
    ok("huge price with no limit (default budget) is rejected",
      (await S.checkWalletSignedTx(oldUnsigned, await withPrice(1000000000n, null), payer)).ok === false);
    const replaced = await variant((t) => { t.ixs[1] = cbPrice(1000000000n); });
    ok("replacing our own small price with a huge one is rejected", (await S.checkWalletSignedTx(u.bytes, replaced.tx, payer)).ok === false);
  }
  {
    const other = await S.generateKeypair();
    const otherAddr = S.b58encode(other.publicKey);
    const v = await variant((t) => {
      t.payer = otherAddr;
      t.ixs[2].keys = t.ixs[2].keys.map((k) => (k.pubkey === payer ? { ...k, pubkey: otherAddr } : k));
      return other;
    });
    const r = await S.checkWalletSignedTx(u.bytes, v.tx, payer);
    ok("a changed fee payer is rejected", r.ok === false);
  }
  {
    const v = await variant((t) => { t.blockhash = S.b58encode(new Uint8Array(32).fill(7)); });
    ok("a changed blockhash is rejected", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === false);
  }
  {
    const v = await variant((t) => { t.ixs = t.ixs.filter((_, i) => i !== 1); });
    const r = await S.checkWalletSignedTx(u.bytes, v.tx, payer);
    ok("removing our SetComputeUnitPrice is accepted (only the base fee remains)", r.ok === true);
  }
  {
    const v = await variant((t) => { t.ixs.push({ programId: CB, keys: [], data: new Uint8Array([4, 1, 0, 0, 0]) }); });
    ok("ComputeBudget SetLoadedAccountsDataSizeLimit is rejected", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === false);
  }
  {
    const extra = S.b58encode((await S.generateKeypair()).publicKey);
    const v = await variant((t) => { t.ixs.push(lh(6, [extra])); t.extraAccounts.push({ pubkey: extra, isSigner: false, isWritable: true }); });
    ok("a Lighthouse assertion that adds a new writable account is rejected", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === false);
  }
  {
    const extra = S.b58encode((await S.generateKeypair()).publicKey);
    const v = await variant((t) => { t.extraAccounts.push({ pubkey: extra, isSigner: false, isWritable: false }); });
    ok("an unused extra read-only account is rejected", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === false);
  }
  {
    const extra = S.b58encode((await S.generateKeypair()).publicKey);
    const v = await variant((t) => { t.ixs.push(lh(6, [extra])); });
    ok("a Lighthouse assertion naming a new read-only account is accepted", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === true);
  }
  {
    const v = await variant((t) => { t.ixs[2].keys[2] = { ...t.ixs[2].keys[2], isWritable: false }; });
    // config made read-only: mine_to accounts flags differ
    const r = await S.checkWalletSignedTx(u.bytes, v.tx, payer);
    ok("making a mine_to account read-only is rejected", r.ok === false);
  }
  {
    const v = await variant(() => "unsigned");
    ok("an unsigned reply is rejected", (await S.checkWalletSignedTx(u.bytes, v.tx, payer)).ok === false);
  }
  {
    const bad = Uint8Array.from(signedSame); bad[10] ^= 1;
    ok("a bad signature is rejected", (await S.checkWalletSignedTx(u.bytes, bad, payer)).ok === false);
  }
  {
    // Captured Phantom signature checked against a different expected wallet.
    ok("real capture checked against another wallet is rejected", (await S.checkWalletSignedTx(orig, ret, payer)).ok === false);
  }

  // Solflare capture and wallet adjustments to our own ComputeBudget instructions.
  {
    const sf = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "solflare_compute_budget_capture.json"), "utf8"));
    const sfOrig = S.b64decode(sf.original.base64);
    const sfRet = S.b64decode(sf.returned.base64);
    const r = await S.checkWalletSignedTx(sfOrig, sfRet, sf.walletAddress);
    ok("real Solflare capture (price replaced by 100000, read-only keys reordered) is accepted", r.ok === true);
    ok("real Solflare capture: the returned transaction is what would be submitted", r.ok && r.base64 === sf.returned.base64);
    const so = decode(sfOrig), sr = decode(sfRet);
    ok("real Solflare capture fixture has the changed price and reordered read-only keys",
      new DataView(sr.ixs[1].data.buffer, sr.ixs[1].data.byteOffset).getBigUint64(1, true) === 100000n
      && JSON.stringify(so.keys) !== JSON.stringify(sr.keys)
      && JSON.stringify(so.keys.slice().sort()) === JSON.stringify(sr.keys.slice().sort()));
    const bad = Uint8Array.from(sfRet); bad[10] ^= 1;
    ok("real Solflare capture with a bad signature is rejected", (await S.checkWalletSignedTx(sfOrig, bad, sf.walletAddress)).ok === false);
  }
  {
    const cbLimit = (n) => { const d = new Uint8Array(5); d[0] = 2; new DataView(d.buffer).setUint32(1, n, true); return { programId: CB, keys: [], data: d }; };
    const check = async (v) => S.checkWalletSignedTx(u.bytes, v.tx, payer);

    // Permute the raw account key list without changing instruction accounts, then sign.
    // Any permutation changes flags according to the fixed header boundaries.
    const permute = async (order) => {
      const d = decode(u.bytes);
      const n = d.keys.length;
      const keys = order.map((i) => d.keys[i]);
      const remap = (old) => { const at = order.indexOf(old); if (at < 0) throw new Error("bad permutation"); return at; };
      const m = S.splitTransaction(u.bytes).message;
      const count = rc(m, 3);
      const afterKeys = count.next + 32 * n;
      let p = afterKeys + 32;
      const ic = rc(m, p); p = ic.next;
      const parts = [m.slice(0, count.next)];
      for (const k of keys) parts.push(S.b58decode(k));
      parts.push(m.slice(afterKeys, p));
      for (let i = 0; i < ic.value; i++) {
        const prog = m[p++];
        const ac = rc(m, p); p = ac.next;
        const acc = Array.from(m.slice(p, p + ac.value)); p += ac.value;
        const dl = rc(m, p); p = dl.next;
        parts.push(new Uint8Array([remap(prog)]), S.compactU16(ac.value), new Uint8Array(acc.map(remap)),
          S.compactU16(dl.value), m.slice(p, p + dl.value));
        p += dl.value;
      }
      const msg = S.concatBytes(parts);
      return { tx: await signedTx(msg, 1, kp) };
    };
    const d = decode(u.bytes);
    const idx = (k) => d.keys.indexOf(k);
    const swapped = (a, b) => {
      const order = d.keys.map((_, i) => i);
      const i = idx(a), j = idx(b);
      [order[i], order[j]] = [order[j], order[i]];
      return order;
    };

    const reordered = await permute(swapped(CB, SUMO.program_id));
    ok("reordering two read-only non-signer account keys is accepted", (await check(reordered)).ok === true);

    const promoted = await permute(swapped(S.TOKEN_PROGRAM, SUMO.config));
    const pd = decode(promoted.tx);
    ok("flag test: reordering made the Token program writable and config read-only",
      pd.flags[pd.keys.indexOf(S.TOKEN_PROGRAM)].writable === true && pd.flags[pd.keys.indexOf(SUMO.config)].writable === false);
    const rp = await check(promoted);
    ok("changing writable flags by reordering account keys is rejected", rp.ok === false && /changed the transaction/.test(rp.error));

    const exact = await variant((t) => { t.ixs[1] = cbPrice(9950000n); }); // 100,000 CU -> 995,000 lamports + 5,000
    ok("replacing our price with one giving exactly 0.001 SOL total is accepted", (await check(exact)).ok === true);
    const over = await variant((t) => { t.ixs[1] = cbPrice(9950010n); });
    const ro = await check(over);
    ok("replacing our price with one pushing the total fee over 0.001 SOL is rejected", ro.ok === false && /0\.001 SOL/.test(ro.error));

    const lim = await variant((t) => { t.ixs[0] = cbLimit(150000); });
    ok("replacing our compute unit limit within the fee cap is accepted", (await check(lim)).ok === true);
    const limOver = await variant((t) => { t.ixs[0] = cbLimit(1000000); t.ixs[1] = cbPrice(1000000n); });
    ok("changing the limit and price together above the fee cap is rejected", (await check(limOver)).ok === false);

    const second = await variant((t) => { t.ixs.splice(2, 0, cbPrice(100000n)); });
    ok("a second SetComputeUnitPrice instruction is rejected", (await check(second)).ok === false);
    const same = await variant((t) => { t.ixs.push(cbPrice(1000n)); });
    ok("an identical duplicate SetComputeUnitPrice instruction is rejected", (await check(same)).ok === false);
    const secondLimit = await variant((t) => { t.ixs.push(cbLimit(100000)); });
    ok("a second SetComputeUnitLimit instruction is rejected", (await check(secondLimit)).ok === false);

    const roles = await variant((t) => {
      const k = t.ixs[2].keys;
      [k[2], k[3]] = [k[3], k[2]]; // config and mint swapped
    });
    ok("mine_to accounts reordered into wrong roles (config and mint) is rejected", (await check(roles)).ok === false);
    const roles2 = await variant((t) => {
      const k = t.ixs[2].keys;
      [k[5], k[6]] = [k[6], k[5]]; // Token program and ATA program swapped
    });
    ok("mine_to accounts reordered into wrong roles (Token and ATA programs) is rejected", (await check(roles2)).ok === false);

    const noLimit = await variant((t) => { t.ixs.splice(0, 1); });
    ok("removing our compute unit limit within the default-budget fee cap is accepted", (await check(noLimit)).ok === true);
    const noLimitOver = await variant((t) => { t.ixs.splice(0, 1); t.ixs[0] = cbPrice(9000000n); });
    ok("removing our limit with a price above the cap under the default budget is rejected", (await check(noLimitOver)).ok === false);
    const none = await variant((t) => { t.ixs.splice(0, 2); });
    ok("removing both ComputeBudget instructions and the unused ComputeBudget account is accepted", (await check(none)).ok === true);

    const noMine = await variant((t) => { t.ixs.splice(2, 1); });
    ok("removing mine_to is rejected", (await check(noMine)).ok === false);
  }

  // Devnet simulation of the new transaction (read-only; nothing is sent).
  if (!process.argv.includes("--offline")) {
    try {
      const RPC = "https://api.devnet.solana.com";
      const rpc = async (m, p) => { const j = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: m, params: p }) })).json(); if (j.error) throw new Error(j.error.message); return j.result; };
      await S.verifyDevnetRpc(RPC);
      const info = await rpc("getAccountInfo", [SUMO.config, { encoding: "base64", commitment: "confirmed" }]);
      const chain = S.decodeConfig(S.b64decode(info.value.data[0]));
      const bh = await rpc("getLatestBlockhash", [{ commitment: "confirmed" }]);
      const w = S.buildUnsignedMineToTx({ programId: SUMO.program_id, feePayer: wallet, payout: wallet, config: SUMO.config, mint: SUMO.mint,
        payoutAta: S.associatedTokenAddress(wallet, SUMO.mint).addressStr, challenge: chain.challenge, guess, recentBlockhash: bh.value.blockhash });
      const sim = await rpc("simulateTransaction", [w.base64, { encoding: "base64", commitment: "confirmed", sigVerify: false }]);
      console.log("devnet simulation: block #" + chain.blocksMined + ", err " + JSON.stringify(sim.value.err) + ", units " + sim.value.unitsConsumed);
      if (String(chain.blocksMined) === cap.block) {
        ok("devnet simulation of the new win transaction succeeds", sim.value.err === null);
        ok("devnet simulation uses fewer CU than the " + S.WIN_COMPUTE_UNIT_LIMIT + " limit", sim.value.unitsConsumed < S.WIN_COMPUTE_UNIT_LIMIT);
      } else {
        console.log("SKIP devnet simulation check: chain moved past block #" + cap.block + ", the known guess may be stale");
      }
      const fee = await rpc("getFeeForMessage", [S.b64encode(S.splitTransaction(w.bytes).message), { commitment: "confirmed" }]);
      console.log("devnet fee for the new win message: " + fee.value + " lamports");
      ok("fee for the new win transaction is 5,100 lamports", fee.value === 5100);
    } catch (e) {
      console.log("SKIP devnet simulation: " + e.message);
    }
  }

  console.log("phantom wallet checks: " + passed + " passed");
})().catch((e) => { console.error(e); process.exit(1); });
