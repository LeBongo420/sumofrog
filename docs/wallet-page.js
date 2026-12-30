/* Sumo Frog read-only wallet header glue for non-mining pages (Stats, Guide, Whitepaper).
   Connects, validates accounts, shows the address in the top-right header, copies and disconnects.
   Never signs transactions, never sends transactions, never talks to an RPC. DOM nodes only, no CDN. */
(function () {
  "use strict";

  const S = window.SumoSolana;
  const WUI = window.SumoWalletUI;
  if (!S || !WUI) return;

  const DEVNET_CHAIN = "solana:devnet";
  const settings = typeof SUMO !== "undefined" ? SUMO : null;

  // Existing temporary fee wallet only: never create one on these pages.
  function feeAddrStr() {
    try {
      const hex = window.localStorage.getItem("sumo.mine.feeSecret");
      if (!hex || !/^[0-9a-f]{128}$/i.test(hex)) return "";
      const pub = new Uint8Array(32);
      for (let i = 0; i < 32; i++) pub[i] = parseInt(hex.substr(64 + i * 2, 2), 16);
      return S.b58encode(pub);
    } catch (_) { return ""; }
  }
  let conn = null; // { wallet, account, address, off, silent }

  function isUserRejection(e) {
    const s = String((e && (e.message || e.name)) || e || "").toLowerCase();
    return /reject|denied|cancel|declin|dismiss|closed/.test(s);
  }

  function pickDevnetAccount(accounts, preferAddress) {
    const list = Array.from(accounts || []);
    const ok = list.filter((a) => a && typeof a.address === "string"
      && (!a.chains || Array.from(a.chains).indexOf(DEVNET_CHAIN) !== -1));
    if (preferAddress) {
      const same = ok.find((a) => a.address === preferAddress);
      if (same) return same;
    }
    return ok[0] || null;
  }

  function validateAccount(account) {
    if (!account || typeof account.address !== "string") {
      return { ok: false, error: "The wallet did not return a Solana address." };
    }
    if (!settings) return { ok: false, error: "Could not load the network settings. Reload the page and try again." };
    const check = S.validatePayoutAddress(account.address, settings, feeAddrStr());
    if (!check.ok) return { ok: false, error: check.error };
    if (account.publicKey) {
      try {
        const raw = Uint8Array.from(account.publicKey);
        if (raw.length !== 32 || S.b58encode(raw) !== check.address) {
          return { ok: false, error: "The wallet's account details do not match its address." };
        }
      } catch (_) {
        return { ok: false, error: "The wallet's account details do not match its address." };
      }
    }
    return { ok: true, address: check.address };
  }

  function clearConnection() {
    if (conn && conn.off) { try { conn.off(); } catch (_) {} }
    conn = null;
    WUI.setConnected(null);
  }

  function onWalletChange(w, props) {
    if (!conn || conn.wallet !== w) return;
    if (WUI.unusableReason(w)) {
      clearConnection();
      return;
    }
    props = props || {};
    if (Object.prototype.hasOwnProperty.call(props, "chains")
        && (!Array.isArray(props.chains) || props.chains.indexOf(DEVNET_CHAIN) === -1)) {
      clearConnection(); return;
    }
    if (Object.prototype.hasOwnProperty.call(props, "features")) {
      const reason = WUI.unusableReason({ name: w.name, chains: w.chains, features: props.features });
      if (reason) { clearConnection(); return; }
    }
    if (props.accounts) {
      const next = pickDevnetAccount(props.accounts, conn.address);
      if (!next) { clearConnection(); return; }
      const v = validateAccount(next);
      if (!v.ok) { clearConnection(); return; }
      conn.account = next;
      conn.address = v.address;
      WUI.setConnected({ name: String(w.name || "Wallet"), address: v.address });
    }
  }

  async function connectWallet(w, opts) {
    const silent = !!(opts && opts.silent);
    const bad = WUI.unusableReason(w);
    if (bad) return { ok: false, error: bad };
    try {
      const res = await w.features["standard:connect"].connect(silent ? { silent: true } : undefined);
      const accounts = (res && res.accounts) || w.accounts || [];
      const account = pickDevnetAccount(accounts);
      if (!account) {
        return { ok: false, error: "No Solana devnet account was returned by the wallet." };
      }
      const v = validateAccount(account);
      if (!v.ok) return { ok: false, error: v.error };
      if (conn && conn.off) { try { conn.off(); } catch (_) {} }
      let off = null;
      const events = w.features && w.features["standard:events"];
      if (events && typeof events.on === "function") {
        try { off = events.on("change", (props) => onWalletChange(w, props)); } catch (_) {}
      }
      conn = { wallet: w, account, address: v.address, off, silent };
      WUI.rememberConnected(w, { silent });
      WUI.setConnected({ name: String(w.name || "Wallet"), address: v.address });
      return { ok: true };
    } catch (e) {
      if (isUserRejection(e)) return { ok: false, cancelled: true };
      return { ok: false, error: (e && e.message) || String(e) };
    }
  }

  async function disconnectWallet() {
    WUI.markDisconnectedByUser();
    const prev = conn;
    clearConnection();
    if (prev && prev.wallet && prev.wallet.features && prev.wallet.features["standard:disconnect"]) {
      try { await prev.wallet.features["standard:disconnect"].disconnect(); } catch (_) {}
    }
  }

  WUI.onChange(() => {
    if (conn && conn.silent && typeof WUI.isDuplicateName === "function" && WUI.isDuplicateName(conn.wallet)) {
      clearConnection();
    }
  });

  WUI.init({
    connect: (w, opts) => connectWallet(w, opts),
    disconnect: () => { disconnectWallet().catch(() => {}); },
  });
})();
