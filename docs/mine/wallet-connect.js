/* Sumo Frog wallet chooser (Wallet Standard discovery + Jupiter-style connect UI).
   Self-contained and page-agnostic so the same header button and chooser can be reused on other
   pages later. It never talks to an RPC and never signs anything: the page passes in the
   connect / disconnect handlers and decides what a connected wallet may do.
   Local static file only: no libraries, no CDN, no innerHTML. */
(function () {
  "use strict";

  const LS_LAST = "sumo.wallet.lastUsed";
  const LS_SKIP_SILENT = "sumo.wallet.noAutoReconnect";
  const DEVNET_CHAIN = "solana:devnet";

  // Official pages, checked 30 Dec 2026.
  const KNOWN = [
    { name: "Phantom", install: "https://phantom.com/download", browse: "https://phantom.com/ul/browse/" },
    { name: "Solflare", install: "https://solflare.com/download", browse: "https://solflare.com/ul/v1/browse/" },
    { name: "Backpack", install: "https://backpack.app/download", browse: "https://backpack.app/ul/v1/browse/" },
  ];

  function storageGet(key) { try { return window.localStorage.getItem(key); } catch (_) { return null; } }
  function storageSet(key, value) { try { window.localStorage.setItem(key, value); return true; } catch (_) { return false; } }
  function storageRemove(key) { try { window.localStorage.removeItem(key); } catch (_) {} }

  function isMobile() {
    const ua = String(navigator.userAgent || "");
    if (/Android|iPhone|iPad|iPod/i.test(ua)) return true;
    return /Macintosh/i.test(ua) && navigator.maxTouchPoints > 1; // iPadOS desktop UA
  }

  function chainsOf(w) {
    try { return Array.isArray(w.chains) ? Array.from(w.chains) : []; } catch (_) { return []; }
  }
  function isSolanaWallet(w) {
    if (!w || typeof w !== "object") return false;
    if (chainsOf(w).some((c) => typeof c === "string" && c.indexOf("solana:") === 0)) return true;
    try { return Object.keys(w.features || {}).some((k) => k.indexOf("solana:") === 0); } catch (_) { return false; }
  }
  function hasConnect(w) {
    const f = w && w.features;
    return !!(f && f["standard:connect"] && typeof f["standard:connect"].connect === "function");
  }
  function hasSign(w) {
    const f = w && w.features;
    return !!(f && f["solana:signTransaction"] && typeof f["solana:signTransaction"].signTransaction === "function");
  }
  function listsDevnet(w) {
    return chainsOf(w).indexOf(DEVNET_CHAIN) !== -1;
  }
  // Why a detected wallet can't be used here, or "" if it can.
  function unusableReason(w) {
    const name = String((w && w.name) || "This wallet");
    if (!hasConnect(w)) return name + " was found but does not let pages connect to it.";
    if (!hasSign(w)) return name + " was found but cannot sign Solana transactions for this page.";
    if (!listsDevnet(w)) return name + " was found but does not support Solana devnet.";
    return "";
  }
  function safeIcon(w) {
    let icon = "";
    try { icon = String((w && w.icon) || ""); } catch (_) { return ""; }
    return /^data:image\/(png|svg\+xml|jpeg|webp|gif)[;,]/i.test(icon) && icon.length < 200000 ? icon : "";
  }
  function walletName(w) { return String((w && w.name) || "Wallet"); }

  const detected = [];
  const listeners = [];
  let started = false;

  function notify() { for (const fn of listeners) { try { fn(); } catch (_) {} } }

  function addWallet(w) {
    if (!isSolanaWallet(w) || detected.indexOf(w) !== -1) return;
    detected.push(w);
    notify();
  }

  function startDiscovery() {
    if (started) return;
    started = true;
    const api = Object.freeze({
      register: function () {
        for (const w of arguments) addWallet(w);
        return function () {};
      },
    });
    window.addEventListener("wallet-standard:register-wallet", function (event) {
      try {
        const cb = event.detail;
        if (typeof cb === "function") cb(api);
      } catch (_) { /* ignore a broken wallet registration */ }
    });
    try {
      window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
    } catch (_) { /* ignore */ }
  }

  const replacedBackpack = new Map();

  function isBackpackImplementation(w) {
    try { return !!window.__backpackWalletStandardImpl && window.__backpackWalletStandardImpl === w; }
    catch (_) { return false; }
  }

  // Every distinct wallet is listed, including wallets that share a name.
  // Only Backpack's early placeholder may be replaced by the full Backpack wallet.
  function detectedByName() {
    replacedBackpack.clear();
    let wallets = detected;
    const bp = detected.filter((w) => w.name === "Backpack");
    if (bp.length === 2) {
      const [first, second] = bp;
      let keep = null, drop = null;
      if (unusableReason(first) && !unusableReason(second)) {
        keep = second; drop = first;
      } else if (isBackpackImplementation(second) && !isBackpackImplementation(first)) {
        // The current extension's early wallet forwards to its full implementation.
        keep = !unusableReason(second) ? second : first; drop = keep === second ? first : second;
      }
      if (drop) {
        replacedBackpack.set(drop, keep);
        wallets = detected.filter((w) => w !== drop);
      }
    }
    const out = wallets.map((w) => ({ key: walletName(w).toLowerCase(), wallet: w, duplicate: false }));
    for (const e of out) {
      const same = out.filter((x) => x.key === e.key);
      if (same.length > 1) {
        e.duplicate = true;
        e.index = same.indexOf(e) + 1;
        e.count = same.length;
      }
    }
    return out;
  }

  function duplicateName(name) {
    const key = String(name || "").toLowerCase();
    return !!name && detectedByName().filter((e) => e.key === key).length > 1;
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function iconNode(name, w) {
    const src = w ? safeIcon(w) : "";
    if (src) {
      const img = document.createElement("img");
      img.className = "wc-icon";
      img.src = src;
      img.alt = "";
      img.width = 32;
      img.height = 32;
      return img;
    }
    const tile = el("span", "wc-icon wc-letter", String(name || "?").slice(0, 1).toUpperCase());
    tile.setAttribute("aria-hidden", "true");
    return tile;
  }

  function tag(text) { return el("span", "wc-tag", text); }

  const ui = {
    handlers: {},
    connected: null, // { name, address }
    chooserOpen: false,
    menuOpen: false,
    busy: false,
    status: null, // { kind, text }
    lastFocus: null,
    silentTried: false,
  };

  let headerBtn, headerWrap, menu, backdrop, dialog, list, statusBox, closeBtn, mainBtn;

  function shortAddr(a) { return a && a.length > 12 ? a.slice(0, 4) + "…" + a.slice(-4) : String(a || ""); }

  function buildHeader() {
    const slot = document.getElementById("wallet-header-slot");
    if (!slot) return;
    headerWrap = el("div", "wc-header");
    headerBtn = el("button", "btn wc-header-btn", "Connect");
    headerBtn.type = "button";
    headerBtn.id = "btn-connect-header";
    headerBtn.setAttribute("aria-haspopup", "dialog");
    headerBtn.addEventListener("click", () => {
      if (ui.connected) toggleMenu();
      else openChooser(headerBtn);
    });
    menu = el("div", "wc-menu");
    menu.id = "wallet-menu";
    menu.hidden = true;
    menu.setAttribute("role", "menu");
    const copy = el("button", "wc-menu-item", "Copy address");
    copy.type = "button";
    copy.id = "btn-wallet-copy";
    copy.setAttribute("role", "menuitem");
    copy.addEventListener("click", () => { closeMenu(); copyAddress(); });
    const disc = el("button", "wc-menu-item", "Disconnect");
    disc.type = "button";
    disc.id = "btn-wallet-menu-disconnect";
    disc.setAttribute("role", "menuitem");
    disc.addEventListener("click", () => { closeMenu(); if (ui.handlers.disconnect) ui.handlers.disconnect(); });
    menu.appendChild(copy);
    menu.appendChild(disc);
    headerWrap.appendChild(headerBtn);
    headerWrap.appendChild(menu);
    slot.appendChild(headerWrap);
    document.addEventListener("click", (e) => {
      if (ui.menuOpen && headerWrap && !headerWrap.contains(e.target)) closeMenu();
    });
  }

  function toggleMenu() {
    if (ui.menuOpen) closeMenu();
    else {
      ui.menuOpen = true;
      menu.hidden = false;
      headerBtn.setAttribute("aria-expanded", "true");
      const first = menu.querySelector("button");
      if (first) first.focus();
    }
  }
  function closeMenu() {
    if (!menu) return;
    ui.menuOpen = false;
    menu.hidden = true;
    if (headerBtn) headerBtn.setAttribute("aria-expanded", "false");
  }

  async function copyAddress() {
    if (!ui.connected) return;
    try {
      await navigator.clipboard.writeText(ui.connected.address);
      if (ui.handlers.log) ui.handlers.log("WALLET", "Connected wallet address copied.");
    } catch (_) {
      window.prompt("Copy this wallet address:", ui.connected.address);
    }
  }

  function buildChooser() {
    backdrop = el("div", "wc-backdrop");
    backdrop.id = "wallet-chooser-backdrop";
    backdrop.hidden = true;
    dialog = el("div", "wc-dialog");
    dialog.id = "wallet-chooser";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "wallet-chooser-title");
    dialog.tabIndex = -1;
    const head = el("div", "wc-head");
    const title = el("h2", "wc-title", "Connect a wallet");
    title.id = "wallet-chooser-title";
    closeBtn = el("button", "wc-close", "Close");
    closeBtn.type = "button";
    closeBtn.id = "btn-wallet-chooser-close";
    closeBtn.addEventListener("click", () => closeChooser());
    head.appendChild(title);
    head.appendChild(closeBtn);
    statusBox = el("p", "wc-status");
    statusBox.id = "wallet-chooser-status";
    statusBox.setAttribute("role", "status");
    statusBox.setAttribute("aria-live", "polite");
    statusBox.hidden = true;
    list = el("div", "wc-list");
    list.id = "wallet-chooser-list";
    const help = el("p", "wc-help", "Devnet only: switch your wallet to devnet or testnet mode before mining.");
    help.id = "wallet-chooser-help";
    dialog.appendChild(head);
    dialog.appendChild(statusBox);
    dialog.appendChild(list);
    dialog.appendChild(help);
    backdrop.appendChild(dialog);
    backdrop.addEventListener("mousedown", (e) => { if (e.target === backdrop) closeChooser(); });
    document.body.appendChild(backdrop);
  }

  function focusables() {
    return Array.from(dialog.querySelectorAll("button:not([disabled]), a[href]"));
  }

  document.addEventListener("keydown", (e) => {
    if (ui.chooserOpen) {
      if (e.key === "Escape") { e.preventDefault(); closeChooser(); return; }
      if (e.key === "Tab") {
        const f = focusables();
        if (!f.length) { e.preventDefault(); dialog.focus(); return; }
        const first = f[0], last = f[f.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === dialog)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
        else if (!dialog.contains(active)) { e.preventDefault(); first.focus(); }
      }
    } else if (ui.menuOpen && e.key === "Escape") {
      closeMenu();
      if (headerBtn) headerBtn.focus();
    }
  });

  function row(opts) {
    // opts: { name, wallet, detected, lastUsed, usable, reason, action: fn | href, actionLabel }
    const li = el("div", "wc-row");
    li.setAttribute("data-wallet-name", opts.name);
    let main;
    if (opts.href) {
      main = el("a", "wc-row-main");
      main.href = opts.href;
      main.target = "_blank";
      main.rel = "noopener noreferrer";
    } else {
      main = el("button", "wc-row-main");
      main.type = "button";
      if (!opts.usable) main.disabled = true;
      else main.addEventListener("click", opts.action);
    }
    main.appendChild(iconNode(opts.name, opts.wallet));
    main.appendChild(el("span", "wc-name", opts.name));
    const tags = el("span", "wc-tags");
    if (opts.duplicate) tags.appendChild(tag("Same name: " + opts.duplicate));
    if (opts.detected) tags.appendChild(tag("Detected"));
    if (opts.lastUsed) tags.appendChild(tag("Last used"));
    if (opts.actionLabel) tags.appendChild(tag(opts.actionLabel));
    main.appendChild(tags);
    li.appendChild(main);
    if (opts.reason) li.appendChild(el("p", "wc-reason", "[NOT AVAILABLE] " + opts.reason));
    rowIds.set(li, opts.href ? { install: opts.name.toLowerCase() } : { wallet: opts.wallet });
    return li;
  }

  const rowIds = new WeakMap();

  function sameRow(before, after) {
    if (!before || !after) return false;
    if (before.install !== undefined || after.install !== undefined)
      return before.install !== undefined && before.install === after.install;
    const w = replacedBackpack.get(before.wallet) || before.wallet;
    return w === after.wallet;
  }

  function restoreRowFocus(before) {
    if (!before || !ui.chooserOpen) return;
    const match = Array.from(list.children).find((li) => sameRow(before, rowIds.get(li)));
    const target = match && match.querySelector(".wc-row-main");
    if (target && !target.disabled) {
      target.focus();
      ui.pendingFocus = null;
    } else {
      closeBtn.focus();
      ui.pendingFocus = ui.busy ? before : null;
    }
  }

  function renderList() {
    if (!list) return;
    const active = document.activeElement;
    let focused = null;
    if (ui.chooserOpen && active) {
      if (list.contains(active)) {
        const li = active.closest(".wc-row");
        if (li) focused = rowIds.get(li) || null;
      } else if (ui.pendingFocus && active === closeBtn && !ui.busy) {
        // The selected wallet was disabled while connecting. Return to it if it is available again.
        focused = ui.pendingFocus;
      } else if (ui.pendingFocus && (active === document.body || active === document.documentElement)) {
        focused = ui.pendingFocus;
      }
    }
    while (list.firstChild) list.removeChild(list.firstChild);
    const stored = storageGet(LS_LAST) || "";
    const entries = detectedByName();
    const last = stored && entries.filter((e) => e.key === stored.toLowerCase()).length > 1 ? "" : stored;
    const mobile = isMobile();
    const here = window.location.href.split("#")[0];
  
    const top = entries.slice().sort((a, b) => {
      const al = walletName(a.wallet) === last ? 0 : 1;
      const bl = walletName(b.wallet) === last ? 0 : 1;
      return al - bl;
    });
    for (const e of top) {
      const w = e.wallet;
      const name = walletName(w);
      const reason = unusableReason(w);
      list.appendChild(row({
        name, wallet: w, detected: true, lastUsed: !e.duplicate && name === last,
        duplicate: e.duplicate ? e.index + " of " + e.count : "",
        usable: !reason && !ui.busy, reason,
        action: () => pick(w),
      }));
    }
    const more = KNOWN.filter((k) => !entries.some((e) => e.key === k.name.toLowerCase()));
    if (more.length) {
      if (entries.length) list.appendChild(el("p", "wc-section", "More wallets"));
      for (const k of more) {
        let href = k.install;
        let label = "Install";
        if (mobile) {
          href = k.browse + encodeURIComponent(here) + "?ref=" + encodeURIComponent(window.location.origin);
          label = "Open in app";
        }
        list.appendChild(row({ name: k.name, wallet: null, detected: false, lastUsed: k.name === last, usable: true, href, actionLabel: label }));
      }
    }
    if (focused) restoreRowFocus(focused);
  }

  function renderStatus() {
    if (!statusBox) return;
    if (!ui.status) { statusBox.hidden = true; statusBox.textContent = ""; return; }
    statusBox.hidden = false;
    statusBox.dataset.kind = ui.status.kind;
    const prefix = { connecting: "[CONNECTING] ", cancelled: "[CANCELLED] ", error: "[ERROR] " }[ui.status.kind] || "";
    statusBox.textContent = prefix + ui.status.text;
  }

  function pick(w) {
    if (ui.busy || !ui.handlers.connect) return;
    ui.busy = true;
    setStatus("connecting", "Approve the connection in " + walletName(w) + ".");
    renderList();
    // Some browsers don't focus a button when it is clicked.
    if (ui.chooserOpen && (!dialog.contains(document.activeElement))) {
      ui.pendingFocus = { wallet: w };
      closeBtn.focus();
    }
    Promise.resolve()
      .then(() => ui.handlers.connect(w, { silent: false }))
      .then((res) => {
        ui.busy = false;
        if (res && res.ok) { closeChooser(); return; }
        if (res && res.cancelled) setStatus("cancelled", "Connection cancelled in the wallet.");
        else setStatus("error", (res && res.error) || "Could not connect.");
        renderList();
      }, (e) => {
        ui.busy = false;
        setStatus("error", "Could not connect: " + ((e && e.message) || e));
        renderList();
      });
  }

  function setStatus(kind, text) {
    ui.status = text ? { kind, text } : null;
    renderStatus();
  }

  function openChooser(from) {
    if (!dialog || ui.connected) return;
    ui.lastFocus = from || document.activeElement;
    ui.status = null;
    renderStatus();
    renderList();
    backdrop.hidden = false;
    ui.chooserOpen = true;
    closeBtn.focus();
  }

  function closeChooser() {
    if (!dialog || !ui.chooserOpen) return;
    backdrop.hidden = true;
    ui.chooserOpen = false;
    ui.pendingFocus = null;
    const back = ui.lastFocus;
    ui.lastFocus = null;
    if (back && typeof back.focus === "function" && document.contains(back)) back.focus();
  }

  function renderButtons() {
    const c = ui.connected;
    if (headerBtn) {
      headerBtn.textContent = c ? shortAddr(c.address) : "Connect";
      headerBtn.classList.toggle("is-connected", !!c);
      headerBtn.setAttribute("aria-label", c ? "Connected wallet " + shortAddr(c.address) + ", open wallet menu" : "Connect");
      headerBtn.setAttribute("aria-haspopup", c ? "menu" : "dialog");
      if (!c) headerBtn.removeAttribute("aria-expanded");
    }
    if (!c) closeMenu();
    if (mainBtn) {
      mainBtn.hidden = !!c;
    }
  }

  // Let wallets that register together all arrive before deciding which one to reconnect to.
  let silentScheduled = false;
  function scheduleSilentReconnect() {
    if (silentScheduled || ui.silentTried) return;
    silentScheduled = true;
    Promise.resolve().then(() => {
      silentScheduled = false;
      maybeSilentReconnect();
    });
  }

  function maybeSilentReconnect() {
    if (ui.silentTried || ui.connected || !ui.handlers.connect) return;
    if (storageGet(LS_SKIP_SILENT) === "1") return;
    const last = storageGet(LS_LAST);
    if (!last) return;
    if (duplicateName(last)) {
      ui.silentTried = true; // ambiguous: require the user to choose for this page load
      return;
    }
    const entry = detectedByName().find((e) => walletName(e.wallet) === last);
    if (!entry || unusableReason(entry.wallet)) return;
    ui.silentTried = true;
    try {
      Promise.resolve(ui.handlers.connect(entry.wallet, { silent: true })).catch(() => {});
    } catch (_) { /* silent reconnect fails quietly */ }
  }

  function canAutoReconnect(w) {
    return storageGet(LS_SKIP_SILENT) !== "1" && !!w && storageGet(LS_LAST) === walletName(w)
      && !duplicateName(walletName(w));
  }

  function init(handlers) {
    ui.handlers = handlers || {};
    mainBtn = document.getElementById("btn-connect-main");
    if (mainBtn) mainBtn.addEventListener("click", () => openChooser(mainBtn));
    renderButtons();
    scheduleSilentReconnect();
  }

  function setConnected(info) {
    ui.connected = info ? { name: String(info.name || "Wallet"), address: String(info.address || "") } : null;
    if (info) closeChooser();
    renderButtons();
  }

  // Save the preference only when a connection succeeds, not on every UI render.
  function rememberConnected(w, opts) {
    ui.silentTried = true;
    if (opts && opts.silent) return; // never undo a Disconnect chosen on another page
    storageSet(LS_LAST, walletName(w));
    storageRemove(LS_SKIP_SILENT);
  }

  function markDisconnectedByUser() {
    ui.silentTried = true;
    if (!storageSet(LS_SKIP_SILENT, "1")) storageRemove(LS_LAST);
  }

  function build() {
    buildHeader();
    buildChooser();
    // Register before discovery: already-loaded wallets register synchronously during startDiscovery().
    listeners.push(() => {
      if (ui.chooserOpen) renderList();
      scheduleSilentReconnect();
    });
    startDiscovery();
    renderButtons();
    scheduleSilentReconnect();
  }

  window.SumoWalletUI = {
    init,
    setConnected,
    rememberConnected,
    canAutoReconnect,
    markDisconnectedByUser,
    detectedWallets: () => detected.slice(),
    isDuplicateName: (w) => !!w && duplicateName(walletName(w)),
    unusableReason,
    onChange: (fn) => { listeners.push(fn); },
    lastUsed: () => storageGet(LS_LAST) || "",
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build);
  else build();
})();
