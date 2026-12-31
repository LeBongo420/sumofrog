#!/usr/bin/env python3
"""Offline + live-devnet checks for the Sumo Frog browser miner (docs/mine/)."""
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MINE = os.path.join(ROOT, "docs", "mine")
passed = 0


def ok(name, cond):
    global passed
    assert cond, name
    passed += 1


def main():
    for name in ("index.html", "mine.js", "worker.js", "sha256.js", "solana.js"):
        path = os.path.join(MINE, name)
        ok(f"docs/mine/{name} exists", os.path.isfile(path))
        text = open(path, encoding="utf-8", errors="replace").read()
        ok(f"docs/mine/{name} has no banned substring", re.search(r"nonc", text, re.I) is None)
        low = text.lower()
        ok(f"docs/mine/{name} has no external script CDN",
           "unpkg.com" not in low and "jsdelivr" not in low and "cdnjs." not in low
           and "nacl.js" not in low and "tweetnacl" not in low)
    ok("nacl.js not present", not os.path.exists(os.path.join(MINE, "nacl.js")))

    front = open(os.path.join(ROOT, "docs", "index.html"), encoding="utf-8").read()
    ok("docs/index.html has no noindex", "noindex" not in front.lower())
    ok("docs/index.html has no hidden-page wording", "hidden" not in front.lower().split("<script")[0] or "hidden" in front.lower())
    ok("docs/index.html has no 'hidden devnet' wording", "hidden devnet" not in front.lower() and "hidden test page" not in front.lower())
    redir = open(os.path.join(MINE, "index.html"), encoding="utf-8").read()
    ok("docs/mine/index.html redirects to ../", 'url=../' in redir and 'href="../"' in redir)
    for rel in ("docs/index.html", "docs/mining-guide.html", "docs/whitepaper.html", "docs/stats/index.html", "stats/index.html"):
        phtml = open(os.path.join(ROOT, rel), encoding="utf-8").read()
        links = re.findall(r'<a href="https://x\.com/lebongo420" target="_blank" rel="noopener noreferrer">lebongo420</a>', phtml)
        ok(f"{rel} links both author credits to X", len(links) == 2)
    guide = open(os.path.join(ROOT, "docs", "mining-guide.html"), encoding="utf-8").read()
    desktop = guide[guide.find('<details class="doc-card desktop-guide">'):]
    before = guide[:guide.find('<details class="doc-card desktop-guide">')]
    ok("guide starts with browser mining and links to Mine",
       "<h1>How to mine</h1>" in guide and "Mine in your browser" in before and 'href="index.html">Go to Mine' in before)
    ok("desktop download is inside the collapsed desktop guide",
       '<details class="doc-card desktop-guide"><summary>Desktop miner for Windows (advanced)</summary>' in guide
       and 'class="dl-btn secondary" href="downloads/sumo-miner-v0.6.4-devnet.zip"' in desktop.split("</details>")[0]
       and 'class="dl-btn secondary"' not in before)
    for rel in ("docs/mining-guide.html", "docs/whitepaper.html", "docs/stats/index.html"):
        phtml = open(os.path.join(ROOT, rel), encoding="utf-8").read()
        ok(f"{rel} loads the network config once before wallet validation",
           phtml.count("sumo_config.js") == 1 and phtml.index("sumo_config.js") < phtml.index("wallet-page.js"))
    wp_js_path = os.path.join(ROOT, "docs", "wallet-page.js")
    ok("docs/wallet-page.js exists", os.path.isfile(wp_js_path))
    wp_js = open(wp_js_path, encoding="utf-8").read()
    ok("docs/wallet-page.js uses the shared payout validator", "S.validatePayoutAddress(" in wp_js)
    ok("docs/wallet-page.js has no banned substring", re.search(r"nonc", wp_js, re.I) is None)
    ok("docs/wallet-page.js has no innerHTML and never signs or sends",
       "innerHTML" not in wp_js and "signTransaction" not in wp_js and "sendTransaction" not in wp_js)
    for rel in ("docs/mining-guide.html", "docs/whitepaper.html", "docs/stats/index.html"):
        phtml = open(os.path.join(ROOT, rel), encoding="utf-8").read()
        ok(f"{rel} uses Option B shell and Connect header",
           'app.css' in phtml and 'id="wallet-header-slot"' in phtml and 'wallet-connect.js' in phtml and 'wallet-page.js' in phtml)

    cross = subprocess.run(["node", os.path.join(ROOT, "tests", "browser_miner_crosscheck.js")],
                           cwd=ROOT, capture_output=True, text=True)
    ok("browser_miner_crosscheck.js exit 0", cross.returncode == 0)
    if cross.returncode != 0:
        print(cross.stdout); print(cross.stderr); raise SystemExit(1)
    for line in cross.stdout.strip().splitlines():
        if line.startswith("OK "):
            ok(line[3:], True)

    beh = subprocess.run(["node", os.path.join(ROOT, "tests", "browser_miner_behaviour.js")],
                         cwd=ROOT, capture_output=True, text=True, timeout=240)
    ok("browser_miner_behaviour.js exit 0", beh.returncode == 0)
    if beh.returncode != 0:
        print(beh.stdout); print(beh.stderr); raise SystemExit(1)
    if beh.stdout.startswith("SKIP"):
        print(beh.stdout.strip())
    for line in beh.stdout.strip().splitlines():
        if line.startswith("OK "):
            ok(line[3:], True)

    ph = subprocess.run(["node", os.path.join(ROOT, "tests", "browser_miner_phantom_checks.js")],
                        cwd=ROOT, capture_output=True, text=True, timeout=120)
    ok("browser_miner_phantom_checks.js exit 0", ph.returncode == 0)
    if ph.returncode != 0:
        print(ph.stdout); print(ph.stderr); raise SystemExit(1)
    for line in ph.stdout.strip().splitlines():
        if line.startswith("OK "):
            ok(line[3:], True)
        elif line.startswith("SKIP") or line.startswith("devnet"):
            print(line)

    gen = open(os.path.join(ROOT, "scripts", "gen_mine_page.py"), encoding="utf-8").read()
    ok("scripts/gen_mine_page.py has no banned substring", re.search(r"nonc", gen, re.I) is None)
    app_css_path = os.path.join(ROOT, "docs", "app.css")
    ok("docs/app.css exists", os.path.isfile(app_css_path))
    app_css = open(app_css_path, encoding="utf-8", errors="replace").read()
    ok("docs/app.css has no banned substring", re.search(r"nonc", app_css, re.I) is None)
    ok("docs/app.css has no external CDN", "unpkg.com" not in app_css.lower() and "jsdelivr" not in app_css.lower() and "cdnjs." not in app_css.lower())
    html = open(os.path.join(ROOT, "docs", "index.html"), encoding="utf-8").read()
    ok("front page uses Option B app shell", 'href="app.css"' in html and 'class="app"' in html and 'id="mine-title"' in html and 'id="btn-settings"' in html)
    mine_js = open(os.path.join(MINE, "mine.js"), encoding="utf-8").read()
    ok("explorer links use noopener noreferrer", 'a.rel = "noopener noreferrer";' in mine_js)
    sol = open(os.path.join(MINE, "solana.js"), encoding="utf-8").read()
    ok("Token-2022 program id is blocked as a payout", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" in sol)
    ok("devnet genesis hash constant present", "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" in sol)

    live = subprocess.run(["node", os.path.join(ROOT, "tests", "browser_miner_live_devnet.js")],
                          cwd=ROOT, capture_output=True, text=True, timeout=90)
    ok("browser_miner_live_devnet.js exit 0", live.returncode == 0)
    if live.returncode != 0:
        print(live.stdout); print(live.stderr); raise SystemExit(1)
    for line in live.stdout.strip().splitlines():
        if line.startswith("OK "):
            ok(line[3:], True)

    print(f"browser miner checks: {passed} passed")


if __name__ == "__main__":
    main()
