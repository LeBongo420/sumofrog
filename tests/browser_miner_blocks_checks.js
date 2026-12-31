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
ok("newest devnet block in the fixture is #81", blocks[0].block === "81");
ok("block #81 miner is the payout wallet from the event", blocks[0].miner === "J9mCR5YNyYzSz26fVVskRFY96URKStShrUt6c9j5CLgr");
ok("block reward is 20 SUMO", blocks[0].reward === "20000000000" && B.formatSumo(blocks[0].reward) === "20");
ok("blocks are ordered newest first", blocks.map((b) => b.block).join(",") === "81,80,79,78,77");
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

console.log("block history checks: " + passed + " passed");
