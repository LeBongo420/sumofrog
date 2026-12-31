/* Sumo Frog browser miner: Solana helpers (Base58, PDA/ATA, legacy tx). Local only — no CDN. */
(function (root) {
  "use strict";
  const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const SYSTEM_PROGRAM = "11111111111111111111111111111111";
  const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
  const SYSVAR_RENT = "SysvarRent111111111111111111111111111111111";
  const MPL_TOKEN_METADATA = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
  const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
  // Solana devnet's genesis hash. Any RPC whose getGenesisHash differs is not devnet.
  const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
  // Well-known Solana program / sysvar addresses that are not wallets.
  const KNOWN_PROGRAM_IDS = [
    TOKEN_2022_PROGRAM,
    "ComputeBudget111111111111111111111111111111",
    "BPFLoaderUpgradeab1e11111111111111111111111",
    "BPFLoader2111111111111111111111111111111111",
    "BPFLoader1111111111111111111111111111111111",
    "Stake11111111111111111111111111111111111111",
    "Vote111111111111111111111111111111111111111",
    "Config1111111111111111111111111111111111111",
    "AddressLookupTab1e1111111111111111111111111",
    "Ed25519SigVerify111111111111111111111111111",
    "KeccakSecp256k11111111111111111111111111111",
    "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
    "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo",
    "SysvarC1ock11111111111111111111111111111111",
    "SysvarRecentB1ockHashes11111111111111111111",
    "SysvarS1otHashes111111111111111111111111111",
    "SysvarStakeHistory1111111111111111111111111",
    "SysvarEpochSchedu1e111111111111111111111111",
    "SysvarFees111111111111111111111111111111111",
    "Sysvar1nstructions1111111111111111111111111",
    "SysvarS1otHistory11111111111111111111111111",
    "StakeConfig11111111111111111111111111111111",
    "NativeLoader1111111111111111111111111111111",
    "Feature111111111111111111111111111111111111",
  ];
  const MINE_DISC = new Uint8Array([59, 22, 178, 213, 139, 197, 160, 196]);
  const MINE_TO_DISC = new Uint8Array([190, 115, 82, 206, 226, 21, 147, 187]);
  const CONFIG_DISC = new Uint8Array([155, 12, 170, 224, 30, 250, 204, 130]);
  const PDA_MARKER = new TextEncoder().encode("ProgramDerivedAddress");

  function b58encode(bytes) {
    let n = 0n;
    for (const b of bytes) n = n * 256n + BigInt(b);
    let s = "";
    while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
    for (const b of bytes) { if (b === 0) s = "1" + s; else break; }
    return s || "1";
  }
  function b58decode(str) {
    if (typeof str !== "string" || !str) throw new Error("empty");
    let n = 0n;
    for (const c of str) {
      const i = B58.indexOf(c);
      if (i < 0) throw new Error("bad base58");
      n = n * 58n + BigInt(i);
    }
    const out = [];
    while (n > 0n) { out.unshift(Number(n % 256n)); n /= 256n; }
    for (const c of str) { if (c === "1") out.unshift(0); else break; }
    return new Uint8Array(out);
  }
  function b64encode(bytes) {
    if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }
  function b64decode(b64) {
    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(b64, "base64"));
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  }
  function concatBytes(parts) {
    let n = 0;
    for (const p of parts) n += p.length;
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  function u32LE(n) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n, true);
    return b;
  }
  function u64LE(n) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
    return b;
  }
  function compactU16(n) {
    if (n < 128) return new Uint8Array([n]);
    if (n < 16384) return new Uint8Array([ (n & 0x7f) | 0x80, n >> 7 ]);
    return new Uint8Array([ (n & 0x7f) | 0x80, ((n >> 7) & 0x7f) | 0x80, n >> 14 ]);
  }
  function encodePubkey(pk) {
    if (pk instanceof Uint8Array) return pk;
    return b58decode(pk);
  }
  function pubkeyStr(pk) {
    if (typeof pk === "string") return pk;
    return b58encode(pk);
  }

  // ---- Ed25519 via Web Crypto (no CDN) ----
  function webcrypto() {
    if (typeof crypto !== "undefined" && crypto.subtle) return crypto.subtle;
    if (typeof require === "function") {
      try { return require("crypto").webcrypto.subtle; } catch (_) {}
    }
    throw new Error("Web Crypto Ed25519 unavailable");
  }
  function pkcs8FromSeed(seed32) {
    if (!(seed32 instanceof Uint8Array) || seed32.length !== 32) throw new Error("seed must be 32 bytes");
    const header = new Uint8Array([
      0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20
    ]);
    return concatBytes([header, seed32]);
  }
  async function publicFromSeed(seed32) {
    if (typeof require === "function") {
      try {
        const c = require("crypto");
        const der = Buffer.from(pkcs8FromSeed(seed32));
        const keyObj = c.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
        const spki = c.createPublicKey(keyObj).export({ type: "spki", format: "der" });
        return new Uint8Array(spki.slice(spki.length - 32));
      } catch (_) {}
    }
    throw new Error("publicFromSeed requires Node or a 64-byte secret");
  }
  async function generateKeypair() {
    const subtle = webcrypto();
    const kp = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const pkcs8 = new Uint8Array(await subtle.exportKey("pkcs8", kp.privateKey));
    const publicKey = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
    const seed = pkcs8.slice(pkcs8.length - 32);
    const secretKey = concatBytes([seed, publicKey]);
    return { publicKey, secretKey, seed };
  }
  async function keypairFromSecret(secret64) {
    const sk = secret64 instanceof Uint8Array ? secret64 : new Uint8Array(secret64);
    if (sk.length !== 64 && sk.length !== 32) throw new Error("secret must be 32-byte seed or 64-byte Solana secret");
    const seed = sk.length === 64 ? sk.slice(0, 32) : sk;
    let publicKey;
    if (sk.length === 64) publicKey = sk.slice(32);
    else publicKey = await publicFromSeed(seed);
    return { publicKey, secretKey: concatBytes([seed, publicKey]), seed };
  }
  async function sign(message, secretKey) {
    const sk = secretKey instanceof Uint8Array ? secretKey : new Uint8Array(secretKey);
    const seed = sk.slice(0, 32);
    const subtle = webcrypto();
    const priv = await subtle.importKey("pkcs8", pkcs8FromSeed(seed), { name: "Ed25519" }, false, ["sign"]);
    const msg = message instanceof Uint8Array ? message : new Uint8Array(message);
    return new Uint8Array(await subtle.sign({ name: "Ed25519" }, priv, msg));
  }
  async function verify(message, signature, publicKey) {
    const subtle = webcrypto();
    const pub = await subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
    return subtle.verify({ name: "Ed25519" }, pub, signature, message);
  }

  // ---- on-curve check (Ed25519) ----
  // A Solana wallet pubkey must be a valid compressed Ed25519 point.

  function ed25519OnCurve(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length !== 32) return false;
    // Field prime p = 2^255 - 19
    const P = (1n << 255n) - 19n;
    const d = 37095705934669439343138083508754599155403621075259n; // -121665 * inv(121666) mod p — use constant
    // Better: use exact d from RFC
    const D = BigInt("37095705934669439343138083508754599155403621075259"); // will recompute below
    function mod(a) { a %= P; return a < 0n ? a + P : a; }
    function inv(a) {
      // Fermat
      let e = P - 2n, base = mod(a), r = 1n;
      while (e > 0n) { if (e & 1n) r = mod(r * base); base = mod(base * base); e >>= 1n; }
      return r;
    }
    const dConst = mod(-121665n * inv(121666n));
    // Decode y from little-endian, ignore sign bit
    let y = 0n;
    for (let i = 0; i < 32; i++) y |= BigInt(bytes[i]) << BigInt(8 * i);
    const sign = (y >> 255n) & 1n;
    y = y & ((1n << 255n) - 1n);
    if (y >= P) return false;
    // x^2 = (y^2 - 1) / (d*y^2 + 1)
    const y2 = mod(y * y);
    const u = mod(y2 - 1n);
    const v = mod(dConst * y2 + 1n);
    if (v === 0n) return false;
    let x2 = mod(u * inv(v));
    // Check x2 is a quadratic residue: pow(x2, (p-1)/2) == 1 (or 0)
    const legendre = (function (a) {
      let e = (P - 1n) / 2n, base = mod(a), r = 1n;
      while (e > 0n) { if (e & 1n) r = mod(r * base); base = mod(base * base); e >>= 1n; }
      return r;
    })(x2);
    if (x2 === 0n) return sign === 0n; // x=0 only with sign 0
    return legendre === 1n;
  }

  // ---- PDA ----
  function findProgramAddress(seeds, programId) {
    const sha256 = root.sha256 || (typeof require === "function" ? require("./sha256.js").sha256 : null);
    if (!sha256) throw new Error("sha256 not loaded");
    const prog = encodePubkey(programId);
    for (let bump = 255; bump >= 0; bump--) {
      const parts = [];
      for (const s of seeds) parts.push(typeof s === "string" ? new TextEncoder().encode(s) : s);
      parts.push(new Uint8Array([bump]));
      parts.push(prog);
      parts.push(PDA_MARKER);
      const h = sha256(concatBytes(parts));
      if (!ed25519OnCurve(h)) return { address: h, addressStr: b58encode(h), bump };
    }
    throw new Error("unable to find PDA");
  }
  function associatedTokenAddress(owner, mint) {
    return findProgramAddress(
      [encodePubkey(owner), encodePubkey(TOKEN_PROGRAM), encodePubkey(mint)],
      ATA_PROGRAM
    );
  }

  // ---- Config decode (same layout as stats.js) ----
  function decodeConfig(d) {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    let o = 8;
    const pk = () => { const s = b58encode(d.slice(o, o + 32)); o += 32; return s; };
    const pkBytes = () => { const b = d.slice(o, o + 32); o += 32; return b; };
    const u64 = () => { const x = v.getBigUint64(o, true); o += 8; return x; };
    const i64 = () => { const x = v.getBigInt64(o, true); o += 8; return x; };
    // verify disc
    for (let i = 0; i < 8; i++) if (d[i] !== CONFIG_DISC[i]) throw new Error("unexpected config account");
    const authority = pk(), mint = pk(); o += 2;
    const challenge = d.slice(o, o + 32); o += 32;
    const c = {
      authority, mint, challenge,
      target: u64(), initialReward: u64(), halvingInterval: u64(),
      retargetInterval: u64(), targetBlockTime: i64(), maxSupply: u64(),
      blocksMined: u64(), totalMinted: u64(), epochStartTs: i64(), lastSolveTs: i64(),
    };
    c.lastMiner = pk(); c.lastReward = u64();
    const era = c.blocksMined / c.halvingInterval;
    c.nextReward = era >= 64n ? 0n : c.initialReward >> era;
    if (c.nextReward > c.maxSupply - c.totalMinted) c.nextReward = c.maxSupply - c.totalMinted;
    c.difficultyBits = 64 - Math.log2(Number(c.target) + 1);
    return c;
  }

  // ---- Legacy transaction builder ----
  function buildMessage(feePayer, accounts, instructions, recentBlockhash) {
    // Solana legacy message account order: fee payer first, then within each
    // header bucket (writable signers / readonly signers / writable nonsigners /
    // readonly nonsigners) sort by pubkey bytes ascending.
    const fee = pubkeyStr(feePayer);
    const map = new Map();
    function add(pk, isSigner, isWritable) {
      const s = pubkeyStr(pk);
      const prev = map.get(s);
      if (!prev) map.set(s, { pubkey: encodePubkey(pk), isSigner: !!isSigner, isWritable: !!isWritable });
      else {
        prev.isSigner = prev.isSigner || !!isSigner;
        prev.isWritable = prev.isWritable || !!isWritable;
      }
    }
    add(feePayer, true, true);
    for (const ix of instructions) {
      for (const k of ix.keys) add(k.pubkey, k.isSigner, k.isWritable);
      add(ix.programId, false, false);
    }
    for (const a of accounts || []) add(a.pubkey, a.isSigner, a.isWritable);

    function cmpPk(a, b) {
      const x = a.pubkey, y = b.pubkey;
      for (let i = 0; i < 32; i++) if (x[i] !== y[i]) return x[i] - y[i];
      return 0;
    }
    const feeAcc = map.get(fee);
    const rest = [...map.values()].filter((a) => b58encode(a.pubkey) !== fee);
    const wS = rest.filter((a) => a.isSigner && a.isWritable).sort(cmpPk);
    const rS = rest.filter((a) => a.isSigner && !a.isWritable).sort(cmpPk);
    const wU = rest.filter((a) => !a.isSigner && a.isWritable).sort(cmpPk);
    const rU = rest.filter((a) => !a.isSigner && !a.isWritable).sort(cmpPk);
    const ordered = [feeAcc, ...wS, ...rS, ...wU, ...rU];
    const indexOf = new Map(ordered.map((a, i) => [b58encode(a.pubkey), i]));
    const numRequiredSignatures = 1 + wS.length + rS.length;
    const numReadonlySigned = rS.length;
    const numReadonlyUnsigned = rU.length;

    const parts = [];
    parts.push(new Uint8Array([numRequiredSignatures, numReadonlySigned, numReadonlyUnsigned]));
    parts.push(compactU16(ordered.length));
    for (const a of ordered) parts.push(a.pubkey);
    parts.push(typeof recentBlockhash === "string" ? b58decode(recentBlockhash) : recentBlockhash);
    parts.push(compactU16(instructions.length));
    for (const ix of instructions) {
      parts.push(new Uint8Array([indexOf.get(pubkeyStr(ix.programId))]));
      parts.push(compactU16(ix.keys.length));
      parts.push(new Uint8Array(ix.keys.map((k) => indexOf.get(pubkeyStr(k.pubkey)))));
      parts.push(compactU16(ix.data.length));
      parts.push(ix.data);
    }
    return { message: concatBytes(parts), numRequiredSignatures, accountKeys: ordered.map((a) => b58encode(a.pubkey)) };
  }

  async function signTransaction(messageBytes, signers) {
    // signers: [{publicKey, secretKey}, ...] in signature order (fee payer first)
    const sigs = [];
    for (const s of signers) sigs.push(await sign(messageBytes, s.secretKey));
    return concatBytes([compactU16(sigs.length), ...sigs, messageBytes]);
  }

  function buildMineToIx(programId, feePayer, payout, config, mint, payoutAta, challenge, guess) {
    const data = concatBytes([MINE_TO_DISC, challenge, u64LE(guess)]);
    return {
      programId,
      keys: [
        { pubkey: feePayer, isSigner: true, isWritable: true },
        { pubkey: payout, isSigner: false, isWritable: false },
        { pubkey: config, isSigner: false, isWritable: true },
        { pubkey: mint, isSigner: false, isWritable: true },
        { pubkey: payoutAta, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
        { pubkey: ATA_PROGRAM, isSigner: false, isWritable: false },
        { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
      ],
      data,
    };
  }

  function buildSystemTransferIx(from, to, lamports) {
    // SystemProgram::transfer = instruction index 2
    const data = concatBytes([u32LE(2), u64LE(lamports)]);
    return {
      programId: SYSTEM_PROGRAM,
      keys: [
        { pubkey: from, isSigner: true, isWritable: true },
        { pubkey: to, isSigner: false, isWritable: true },
      ],
      data,
    };
  }

  async function buildMineToTx(opts) {
    const {
      programId, feePayer, feeSecret, payout, config, mint, payoutAta,
      challenge, guess, recentBlockhash,
    } = opts;
    const ix = buildMineToIx(programId, feePayer, payout, config, mint, payoutAta, challenge, guess);
    const { message } = buildMessage(feePayer, ix.keys, [ix], recentBlockhash);
    const secret = feeSecret.length === 64 ? feeSecret : null;
    if (!secret) throw new Error("fee secret must be 64-byte Solana secret");
    const signed = await signTransaction(message, [{ publicKey: encodePubkey(feePayer), secretKey: secret }]);
    return { bytes: signed, base64: b64encode(signed), message };
  }

  async function buildSweepTx(opts) {
    const { feePayer, feeSecret, dest, lamports, recentBlockhash } = opts;
    const ix = buildSystemTransferIx(feePayer, dest, lamports);
    const { message } = buildMessage(feePayer, ix.keys, [ix], recentBlockhash);
    const signed = await signTransaction(message, [{ publicKey: encodePubkey(feePayer), secretKey: feeSecret }]);
    return { bytes: signed, base64: b64encode(signed), message };
  }

  // ---- unsigned transactions for a connected wallet (Wallet Standard) ----
  // Builds the mine_to message, but leaves the signature slots empty (all zeros).
  // The connected wallet fills in its own signature; this page never sees its key.
  // Two ComputeBudget instructions come first: our own compute unit limit and a small priority fee price.
  // Phantom adds its own ComputeBudget instructions to a transaction that has none (seen 31 Dec 2026),
  // which changed the message and made the wallet check refuse the win. Phantom's docs say an existing
  // SetComputeUnitPrice stops it adding fee instructions. mine_to itself is unchanged.
  const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
  const LIGHTHOUSE_PROGRAM = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
  const WIN_COMPUTE_UNIT_LIMIT = 100000; // measured mine_to use on devnet: 39,992 CU including both ComputeBudget instructions
  const WIN_COMPUTE_UNIT_PRICE = 1000n; // micro-lamports per CU: 100 lamports priority fee, 5,100 lamports total
  // Most a connected-wallet win may cost in fees, base fee included.
  const MAX_WIN_FEE_LAMPORTS = 1000000n; // 0.001 SOL
  const BASE_FEE_LAMPORTS = 5000n;
  const MAX_COMPUTE_UNIT_LIMIT = 1400000;
  // Solana's default budget when a transaction has no SetComputeUnitLimit (used only for the fee cap).
  const DEFAULT_CU_PER_INSTRUCTION = 200000;

  function buildComputeUnitLimitIx(units) {
    return { programId: COMPUTE_BUDGET_PROGRAM, keys: [], data: concatBytes([new Uint8Array([2]), u32LE(units)]) };
  }
  function buildComputeUnitPriceIx(microLamports) {
    return { programId: COMPUTE_BUDGET_PROGRAM, keys: [], data: concatBytes([new Uint8Array([3]), u64LE(microLamports)]) };
  }

  function buildUnsignedMineToTx(opts) {
    const { programId, feePayer, payout, config, mint, payoutAta, challenge, guess, recentBlockhash } = opts;
    const ix = buildMineToIx(programId, feePayer, payout, config, mint, payoutAta, challenge, guess);
    const ixs = [buildComputeUnitLimitIx(WIN_COMPUTE_UNIT_LIMIT), buildComputeUnitPriceIx(WIN_COMPUTE_UNIT_PRICE), ix];
    const built = buildMessage(feePayer, ix.keys, ixs, recentBlockhash);
    const n = built.numRequiredSignatures;
    const empty = new Uint8Array(64 * n); // zero-filled signature slots
    const bytes = concatBytes([compactU16(n), empty, built.message]);
    return { bytes, base64: b64encode(bytes), message: built.message, numRequiredSignatures: n, accountKeys: built.accountKeys };
  }

  function readCompactU16(bytes, offset) {
    let value = 0;
    let shift = 0;
    let o = offset;
    for (let i = 0; i < 3; i++) {
      if (o >= bytes.length) throw new Error("transaction is cut short");
      const b = bytes[o++];
      value |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return { value, next: o };
      shift += 7;
    }
    throw new Error("bad compact-u16");
  }

  // Splits serialized legacy transaction bytes into signature slots and the message.
  function splitTransaction(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const c = readCompactU16(b, 0);
    const end = c.next + 64 * c.value;
    if (c.value < 1 || end > b.length) throw new Error("transaction is cut short");
    const signatures = [];
    for (let i = 0; i < c.value; i++) signatures.push(b.slice(c.next + 64 * i, c.next + 64 * (i + 1)));
    return { signatures, message: b.slice(end) };
  }

  function sameBytes(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  }

  // Checks what the wallet handed back before anything is sent.
  // The returned message no longer has to be byte-for-byte the one we built, because wallets may add
  // harmless instructions. Instead it is checked instruction by instruction:
  //  - legacy format, exactly one required signature, and the fee payer (account 0) is the connected wallet
  //  - the same recent blockhash
  //  - every account we listed is still there with the same signer/writable flags (the order of keys does not matter;
  //    accounts are compared by resolved public key)
  //  - every instruction we built is still there, unchanged (same program, accounts and data), and mine_to exactly once
  //  - our own ComputeBudget limit and price may be changed or removed by the wallet (at most one of each), under the fee cap
  //  - any extra instruction is only a ComputeBudget SetComputeUnitLimit / SetComputeUnitPrice,
  //    or a Lighthouse assertion (program L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95, first data byte 2 to 17)
  //  - any extra account is read-only, not a signer, and used only by those allowed extra instructions
  //  - the total fee stays at or below MAX_WIN_FEE_LAMPORTS
  //  - the fee payer's signature slot holds a valid Ed25519 signature over the returned message
  // On success the returned transaction (wallet changes included) is what gets submitted.
  function parseLegacyMessage(msg) {
    if (msg.length < 4) throw new Error("message is cut short");
    if (msg[0] & 0x80) throw new Error("not a legacy transaction");
    const header = { required: msg[0], readonlySigned: msg[1], readonlyUnsigned: msg[2] };
    let o = 3;
    const n = readCompactU16(msg, o); o = n.next;
    if (n.value < 1 || n.value > 256) throw new Error("bad account count");
    const keys = [];
    for (let i = 0; i < n.value; i++) {
      if (o + 32 > msg.length) throw new Error("message is cut short");
      keys.push(b58encode(msg.slice(o, o + 32))); o += 32;
    }
    if (new Set(keys).size !== keys.length) throw new Error("duplicate account key");
    if (o + 32 > msg.length) throw new Error("message is cut short");
    const blockhash = b58encode(msg.slice(o, o + 32)); o += 32;
    const ic = readCompactU16(msg, o); o = ic.next;
    const instructions = [];
    for (let i = 0; i < ic.value; i++) {
      if (o >= msg.length) throw new Error("message is cut short");
      const programIndex = msg[o++];
      const ac = readCompactU16(msg, o); o = ac.next;
      if (o + ac.value > msg.length) throw new Error("message is cut short");
      const accountIndexes = Array.from(msg.slice(o, o + ac.value)); o += ac.value;
      const dl = readCompactU16(msg, o); o = dl.next;
      if (o + dl.value > msg.length) throw new Error("message is cut short");
      const data = msg.slice(o, o + dl.value); o += dl.value;
      if (programIndex >= keys.length || accountIndexes.some((k) => k >= keys.length)) throw new Error("account index out of range");
      instructions.push({ programIndex, programId: keys[programIndex], accountIndexes, accounts: accountIndexes.map((k) => keys[k]), data });
    }
    if (o !== msg.length) throw new Error("unexpected bytes after the instructions");
    if (header.required < 1 || header.required > keys.length) throw new Error("bad header");
    if (header.readonlySigned > header.required) throw new Error("bad header");
    if (header.readonlyUnsigned > keys.length - header.required) throw new Error("bad header");
    const flags = keys.map((k, i) => {
      const signer = i < header.required;
      const writable = signer ? i < header.required - header.readonlySigned : i < keys.length - header.readonlyUnsigned;
      return { key: k, signer, writable };
    });
    return { header, keys, flags, blockhash, instructions };
  }

  function ixKey(ix) {
    return ix.programId + "|" + ix.accounts.join(",") + "|" + Array.from(ix.data).join(",");
  }

  function isMineTo(ix, programId) {
    return ix.programId === programId && ix.data.length >= 8 && sameBytes(ix.data.slice(0, 8), MINE_TO_DISC);
  }

  const CHANGED = "The wallet changed the transaction before signing it. Nothing was sent.";

  function checkWalletMessage(wantMsg, gotMsg, feePayer) {
    let want, got;
    try { want = parseLegacyMessage(wantMsg); } catch (e) { return "internal: " + e.message; }
    try { got = parseLegacyMessage(gotMsg); } catch (e) { return CHANGED; }
    const fee = pubkeyStr(feePayer);
    if (got.header.required !== 1 || got.keys[0] !== fee) return CHANGED;
    if (got.blockhash !== want.blockhash) return CHANGED;

    // ComputeBudget limit and price only affect compute and fees. Wallets such as Solflare replace our price,
    // and removing the price can only lower the fee; removing the limit uses Solana's default budget.
    // The fee cap below still applies to whatever is returned.
    const isAdjustableBudget = (ix) => ix.programId === COMPUTE_BUDGET_PROGRAM && ix.accountIndexes.length === 0
      && ((ix.data.length === 5 && ix.data[0] === 2) || (ix.data.length === 9 && ix.data[0] === 3));

    // Accounts we listed must keep their signer/writable flags, wherever they are in the returned key list.
    const gotFlags = new Map(got.flags.map((f) => [f.key, f]));
    for (const f of want.flags) {
      const g = gotFlags.get(f.key);
      if (!g && f.key === COMPUTE_BUDGET_PROGRAM && !f.signer && !f.writable
          && !got.instructions.some((ix) => ix.programId === COMPUTE_BUDGET_PROGRAM)) {
        // The wallet removed both ComputeBudget instructions and the now-unused program account.
        const usedElsewhere = want.instructions.some((ix) => !isAdjustableBudget(ix)
          && (ix.programId === COMPUTE_BUDGET_PROGRAM || ix.accounts.indexOf(COMPUTE_BUDGET_PROGRAM) !== -1));
        if (!usedElsewhere) continue;
      }
      if (!g || g.signer !== f.signer || g.writable !== f.writable) return CHANGED;
    }

    // Every instruction we built must still be there unchanged, except our adjustable ComputeBudget instructions.
    const unmatched = got.instructions.slice();
    for (const ix of want.instructions) {
      if (isAdjustableBudget(ix)) continue;
      const k = ixKey(ix);
      const at = unmatched.findIndex((g) => ixKey(g) === k);
      if (at === -1) return CHANGED;
      unmatched.splice(at, 1);
    }
    const minePrograms = want.instructions.filter((ix) => ix.data.length >= 8 && sameBytes(ix.data.slice(0, 8), MINE_TO_DISC)).map((ix) => ix.programId);
    if (minePrograms.length !== 1) return "internal: expected one mine_to instruction";
    const mineProgram = minePrograms[0];
    if (got.instructions.filter((ix) => isMineTo(ix, mineProgram)).length !== 1) return CHANGED;

    // Whatever is left must be an allowed wallet addition.
    const wantKeys = new Set(want.keys);
    const allowedExtraAccounts = new Set();
    const limits = got.instructions.filter((ix) => ix.programId === COMPUTE_BUDGET_PROGRAM && ix.data[0] === 2).length;
    const prices = got.instructions.filter((ix) => ix.programId === COMPUTE_BUDGET_PROGRAM && ix.data[0] === 3).length;
    if (limits > 1 || prices > 1) return CHANGED;
    for (const ix of unmatched) {
      if (ix.programId === COMPUTE_BUDGET_PROGRAM) {
        if (ix.accountIndexes.length !== 0) return CHANGED;
        if (ix.data.length === 5 && ix.data[0] === 2) continue;
        if (ix.data.length === 9 && ix.data[0] === 3) continue;
        return CHANGED;
      }
      if (ix.programId === LIGHTHOUSE_PROGRAM) {
        if (ix.data.length < 1 || ix.data[0] < 2 || ix.data[0] > 17) return CHANGED;
        for (const a of ix.accounts) allowedExtraAccounts.add(a);
        continue;
      }
      return CHANGED;
    }
    allowedExtraAccounts.add(COMPUTE_BUDGET_PROGRAM);
    allowedExtraAccounts.add(LIGHTHOUSE_PROGRAM);

    // Extra accounts: read-only, not signers, and only there for the allowed extra instructions.
    const usedByOthers = new Set();
    for (const ix of got.instructions) {
      // Allowed extra instructions (ComputeBudget limit/price, Lighthouse assertions) may bring their own accounts.
      if (unmatched.indexOf(ix) !== -1) continue;
      usedByOthers.add(ix.programId);
      for (const a of ix.accounts) usedByOthers.add(a);
    }
    for (const f of got.flags) {
      if (wantKeys.has(f.key)) continue;
      if (f.signer || f.writable) return CHANGED;
      if (!allowedExtraAccounts.has(f.key) || usedByOthers.has(f.key)) return CHANGED;
    }

    // Fee cap: base fee plus the priority fee (compute unit limit times price).
    const priceIx = got.instructions.find((ix) => ix.programId === COMPUTE_BUDGET_PROGRAM && ix.data[0] === 3);
    if (priceIx) {
      const price = new DataView(priceIx.data.buffer, priceIx.data.byteOffset, priceIx.data.byteLength).getBigUint64(1, true);
      const limitIx = got.instructions.find((ix) => ix.programId === COMPUTE_BUDGET_PROGRAM && ix.data[0] === 2);
      let limit;
      if (limitIx) {
        limit = new DataView(limitIx.data.buffer, limitIx.data.byteOffset, limitIx.data.byteLength).getUint32(1, true);
        if (limit > MAX_COMPUTE_UNIT_LIMIT) return CHANGED;
      } else {
        limit = Math.min(MAX_COMPUTE_UNIT_LIMIT, DEFAULT_CU_PER_INSTRUCTION * got.instructions.length);
      }
      const priority = (BigInt(limit) * price + 999999n) / 1000000n;
      if (BASE_FEE_LAMPORTS * BigInt(got.header.required) + priority > MAX_WIN_FEE_LAMPORTS) {
        return "The wallet changed the transaction before signing it: the network fee would be above 0.001 SOL. Nothing was sent.";
      }
    }
    return "";
  }

  async function checkWalletSignedTx(unsignedBytes, signedBytes, feePayer) {
    let want, got;
    try { want = splitTransaction(unsignedBytes); } catch (e) { return { ok: false, error: "internal: " + e.message }; }
    try { got = splitTransaction(signedBytes); } catch (_) { return { ok: false, error: "The wallet returned something that is not a Solana transaction." }; }
    if (got.signatures.length !== want.signatures.length) {
      return { ok: false, error: "The wallet returned the wrong number of signatures. Nothing was sent." };
    }
    const problem = checkWalletMessage(want.message, got.message, feePayer);
    if (problem) return { ok: false, error: problem };
    const msg = got.message;
    // message: 3 header bytes, compact account count, then 32-byte account keys (fee payer first)
    const count = readCompactU16(msg, 3);
    if (msg[0] !== got.signatures.length || count.next + 32 > msg.length) {
      return { ok: false, error: "The signed transaction has an unexpected layout. Nothing was sent." };
    }
    const payer = msg.slice(count.next, count.next + 32);
    if (!sameBytes(payer, encodePubkey(feePayer))) {
      return { ok: false, error: "The signed transaction's fee payer is not the connected wallet. Nothing was sent." };
    }
    const sig = got.signatures[0];
    if (sig.every((x) => x === 0)) return { ok: false, error: "The wallet did not sign the transaction. Nothing was sent." };
    let valid = false;
    try { valid = await verify(msg, sig, payer); } catch (_) { valid = false; }
    if (!valid) return { ok: false, error: "The wallet's signature does not check out. Nothing was sent." };
    const bytes = signedBytes instanceof Uint8Array ? signedBytes : new Uint8Array(signedBytes);
    return { ok: true, bytes, base64: b64encode(bytes), signature: b58encode(sig) };
  }

  // ---- payout validation (mirrors Python parse_payout) ----
  function validatePayoutAddress(text, settings, feeWalletStr) {
    const t = String(text || "").trim().replace(/^["']|["']$/g, "");
    if (!t) return { ok: false, error: "No address given. Paste your wallet's PUBLIC address (the one you'd share to receive coins)." };
    if (t.split(/\s+/).length > 1) {
      return { ok: false, error: "That looks like a list of words (a seed phrase?). NEVER type a seed phrase into anything. Paste only your wallet's PUBLIC address." };
    }
    if (t.startsWith("[") || t.includes(",")) {
      return { ok: false, error: "That looks like the contents of a key file. Never share or paste key files. Paste only your wallet's PUBLIC address." };
    }
    if (t.length > 44) {
      return { ok: false, error: "That's too long to be a wallet address. It might be a PRIVATE key: never paste one anywhere. Paste only your wallet's PUBLIC address (32 to 44 letters and numbers)." };
    }
    let bytes;
    try { bytes = b58decode(t); } catch (_) {
      return { ok: false, error: "That isn't a valid Solana address. Check you copied all of it." };
    }
    if (bytes.length !== 32) {
      return { ok: false, error: "That isn't a valid Solana address. Check you copied all of it." };
    }
    const s = b58encode(bytes); // canonical
    const bad = new Set([SYSTEM_PROGRAM, TOKEN_PROGRAM, ATA_PROGRAM, SYSVAR_RENT, MPL_TOKEN_METADATA,
      "11111111111111111111111111111111"].concat(KNOWN_PROGRAM_IDS));
    // default pubkey (all zeros)
    if ([...bytes].every((b) => b === 0) || bad.has(s)) {
      return { ok: false, error: "That's a Solana system address, not a wallet." };
    }
    const sumo = new Set([
      settings.program_id,
      settings.config,
      settings.mint,
    ].filter(Boolean));
    // Also derive config/mint PDAs from program_id
    try {
      const cfgPda = findProgramAddress([new TextEncoder().encode("config")], settings.program_id);
      const mintPda = findProgramAddress([new TextEncoder().encode("mint")], settings.program_id);
      sumo.add(cfgPda.addressStr);
      sumo.add(mintPda.addressStr);
    } catch (_) {}
    if (sumo.has(s)) {
      return { ok: false, error: "That's a Sumo Frog program address, not a wallet." };
    }
    if (feeWalletStr && s === feeWalletStr) {
      return { ok: false, error: "That's this page's temporary fee wallet. Paste a DIFFERENT wallet you control for rewards." };
    }
    if (!ed25519OnCurve(bytes)) {
      return { ok: false, error: "That's a program-controlled address (like a token account), not a normal wallet. Coins sent there could be stuck for good. Use your wallet's main PUBLIC address." };
    }
    return { ok: true, address: s, bytes };
  }

  function validateRpcUrl(url) {
    const t = String(url || "").trim();
    if (!t) return { ok: false, error: "RPC URL is empty." };
    let u;
    try { u = new URL(t); } catch (_) { return { ok: false, error: "That isn't a valid URL." }; }
    if (u.protocol === "https:") return { ok: true, url: t };
    if (u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
      return { ok: true, url: t };
    }
    return { ok: false, error: "RPC must be https:// or http://127.0.0.1 / localhost." };
  }

  // Ask the RPC for its genesis hash and refuse anything that is not Solana devnet.
  async function verifyDevnetRpc(rpcUrl, options) {
    const v = validateRpcUrl(rpcUrl);
    if (!v.ok) throw new Error(v.error);
    let hash;
    try {
      hash = options ? await rpc(v.url, "getGenesisHash", [], options) : await rpc(v.url, "getGenesisHash", []);
    } catch (e) {
      const err = new Error("Could not check whether this RPC is Solana devnet (" + e.message + "). Nothing was sent.");
      if (e && e.code) err.code = e.code;
      throw err;
    }
    if (hash !== DEVNET_GENESIS_HASH) {
      throw new Error("This RPC is not Solana devnet (its genesis hash does not match devnet). Refusing to use it, so nothing can touch mainnet or another network.");
    }
    return { ok: true, url: v.url, genesisHash: hash };
  }

  // Every RPC call, including reading its response, has a time limit. Wallet approvals do not.
  const RPC_TIMEOUT_MS = 15000;
  async function rpc(url, method, params, options) {
    const controller = new AbortController();
    const outer = options && options.signal;
    let timer = null;
    let onAbort = null;
    try {
      const cancelled = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const e = new Error("Devnet did not respond within 15 seconds.");
          e.code = "RPC_TIMEOUT";
          reject(e);
          controller.abort();
        }, RPC_TIMEOUT_MS);
        onAbort = () => {
          const e = new Error("Request cancelled.");
          e.code = "RPC_CANCELLED";
          reject(e);
          controller.abort();
        };
        if (outer) {
          if (outer.aborted) onAbort();
          else outer.addEventListener("abort", onAbort, { once: true });
        }
      });
      cancelled.catch(() => {});
      if (outer && outer.aborted) return await cancelled;
      return await Promise.race([rpcRequest(url, method, params, controller.signal), cancelled]);
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (outer && onAbort) outer.removeEventListener("abort", onAbort);
    }
  }

  async function rpcRequest(url, method, params, signal) {
    const r = await fetch(url, {
      signal,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!r.ok) {
      const text = await r.text().catch(() => "");
      throw new Error(method + ": HTTP " + r.status + (text ? " " + text.slice(0, 120) : ""));
    }
    const j = await r.json();
    if (j.error) throw new Error(method + ": " + j.error.message);
    return j.result;
  }

  const api = {
    B58, SYSTEM_PROGRAM, TOKEN_PROGRAM, ATA_PROGRAM, SYSVAR_RENT, MPL_TOKEN_METADATA, TOKEN_2022_PROGRAM, KNOWN_PROGRAM_IDS, DEVNET_GENESIS_HASH,
    MINE_DISC, MINE_TO_DISC, CONFIG_DISC,
    b58encode, b58decode, b64encode, b64decode, concatBytes, u32LE, u64LE, compactU16,
    generateKeypair, keypairFromSecret, sign, verify, isOnCurve: ed25519OnCurve, ed25519OnCurve,
    findProgramAddress, associatedTokenAddress, decodeConfig,
    buildMessage, signTransaction, buildMineToIx, buildSystemTransferIx, buildMineToTx, buildSweepTx,
    buildUnsignedMineToTx, splitTransaction, checkWalletSignedTx,
    COMPUTE_BUDGET_PROGRAM, LIGHTHOUSE_PROGRAM, WIN_COMPUTE_UNIT_LIMIT, WIN_COMPUTE_UNIT_PRICE, MAX_WIN_FEE_LAMPORTS,
    validatePayoutAddress, validateRpcUrl, verifyDevnetRpc, rpc, pubkeyStr, encodePubkey,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else Object.assign(root, { SumoSolana: api });
})(typeof self !== "undefined" ? self : globalThis);
