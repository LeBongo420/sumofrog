#!/usr/bin/env python3
"""Solders reference for the connected-wallet (unsigned) win transaction.

Builds the win message with solders from the vector in /tmp/sumo_tx2.json (or the built-in copy of it):
ComputeBudget SetComputeUnitLimit (100,000), SetComputeUnitPrice (1,000 micro-lamports), then mine_to.
then prints JSON: the unsigned transaction bytes (one empty signature slot + message) and the same
transaction signed by the fee-payer test key, plus which signature slot the fee payer fills.
Used by tests/browser_miner_crosscheck.js. Offline only; no network.
"""
import json
import os
import sys

from solders.hash import Hash
from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.message import Message
from solders.pubkey import Pubkey
from solders.signature import Signature
from solders.transaction import Transaction

FALLBACK = {
    "seed_hex": "09" * 32,
    "payout": None,
}

DISC = bytes([190, 115, 82, 206, 226, 21, 147, 187])
TOKEN = Pubkey.from_string("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
ATA_PROG = Pubkey.from_string("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL")
SYSTEM = Pubkey.from_string("11111111111111111111111111111111")


def build(v, fee_is_payout):
    kp = Keypair.from_seed(bytes.fromhex(v["seed_hex"]))
    fee_payer = kp.pubkey()
    payout = fee_payer if fee_is_payout else Pubkey.from_string(v["payout"])
    if fee_is_payout:
        ata, _ = Pubkey.find_program_address([bytes(payout), bytes(TOKEN), bytes(Pubkey.from_string(v["mint"]))], ATA_PROG)
    else:
        ata = Pubkey.from_string(v["ata"])
    data = DISC + bytes.fromhex(v["challenge"]) + int(v["guess"]).to_bytes(8, "little")
    ix = Instruction(Pubkey.from_string(v["program"]), data, [
        AccountMeta(fee_payer, True, False),
        AccountMeta(payout, False, False),
        AccountMeta(Pubkey.from_string(v["config"]), False, True),
        AccountMeta(Pubkey.from_string(v["mint"]), False, True),
        AccountMeta(ata, False, True),
        AccountMeta(TOKEN, False, False),
        AccountMeta(ATA_PROG, False, False),
        AccountMeta(SYSTEM, False, False),
    ])
    compute_budget = Pubkey.from_string("ComputeBudget111111111111111111111111111111")
    cu_limit = Instruction(compute_budget, bytes([2]) + (100000).to_bytes(4, "little"), [])
    cu_price = Instruction(compute_budget, bytes([3]) + (1000).to_bytes(8, "little"), [])
    msg = Message.new_with_blockhash([cu_limit, cu_price, ix], fee_payer, Hash.from_string(v["blockhash"]))
    unsigned = Transaction.populate(msg, [Signature.default()])
    signed = Transaction.new_unsigned(msg)
    signed.sign([kp], Hash.from_string(v["blockhash"]))
    keys = [str(k) for k in msg.account_keys]
    return {
        "fee_payer": str(fee_payer),
        "payout": str(payout),
        "ata": str(ata),
        "message_hex": bytes(msg).hex(),
        "unsigned_hex": bytes(unsigned).hex(),
        "signed_hex": bytes(signed).hex(),
        "signature_hex": bytes(signed.signatures[0]).hex(),
        "num_required_signatures": msg.header.num_required_signatures,
        "fee_payer_slot": keys.index(str(fee_payer)),
    }


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else "/tmp/sumo_tx2.json"
    if not os.path.isfile(path):
        print(json.dumps({"error": "vector missing: " + path}))
        sys.exit(2)
    v = json.load(open(path))
    out = {"separate_payout": build(v, False), "wallet_pays_and_receives": build(v, True), "vector": {
        "program": v["program"], "config": v["config"], "mint": v["mint"], "challenge": v["challenge"],
        "guess": v["guess"], "blockhash": v["blockhash"], "payout": v["payout"], "ata": v["ata"],
        "seed_hex": v["seed_hex"], "tx_hex": v.get("tx_hex"),
    }}
    print(json.dumps(out))


if __name__ == "__main__":
    main()
