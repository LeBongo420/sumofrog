/* Sumo Frog browser miner worker: grinds guess numbers with pure-JS SHA-256. */
/* global sha256Prefix64, sha256FinishGuess, workValue, importScripts */
"use strict";
importScripts("sha256.js");

let running = false;
let prefixState = null;
let target = 0n;
let startGuess = 0n;
let stride = 1n;
let workerId = 0;
let guess = 0n; // next guess number this worker will try (kept across pause/resume)
let paused = false;

self.onmessage = function (ev) {
  const msg = ev.data || {};
  if (msg.type === "stop") {
    running = false;
    paused = false;
    return;
  }
  if (msg.type === "pause") {
    // Stop hashing but remember where we were, so mining can carry on after a wallet approval.
    if (running) { running = false; paused = true; }
    return;
  }
  if (msg.type === "resume") {
    if (paused && prefixState) {
      paused = false;
      running = true;
      grind();
    }
    return;
  }
  if (msg.type === "start") {
    const challenge = new Uint8Array(msg.challenge);
    const payout = new Uint8Array(msg.payout);
    const prefix = new Uint8Array(64);
    prefix.set(challenge, 0);
    prefix.set(payout, 32);
    prefixState = sha256Prefix64(prefix);
    target = BigInt(msg.target);
    workerId = msg.workerId | 0;
    const numWorkers = msg.numWorkers | 0;
    stride = BigInt(numWorkers);
    startGuess = BigInt(msg.startGuess) + BigInt(workerId);
    guess = startGuess;
    paused = false;
    running = true;
    grind();
  }
};

function grind() {
  let hashed = 0;
  let lastReport = Date.now();
  const REPORT_MS = 250;
  const BATCH = 2000;

  function step() {
    if (!running) return;
    const t0 = Date.now();
    for (let i = 0; i < BATCH; i++) {
      const h = sha256FinishGuess(prefixState, guess);
      hashed++;
      if (workValue(h) <= target) {
        running = false;
        paused = true; // can be resumed if this win is rejected or stale
        self.postMessage({ type: "found", guess: guess.toString(), hashed, workerId });
        guess += stride;
        return;
      }
      guess += stride;
    }
    const now = Date.now();
    if (now - lastReport >= REPORT_MS) {
      self.postMessage({ type: "progress", hashed, guess: guess.toString(), workerId });
      hashed = 0;
      lastReport = now;
    }
    // Yield so the browser can paint / handle stop messages.
    const spent = Date.now() - t0;
    setTimeout(step, spent > 8 ? 0 : 0);
  }
  step();
}
