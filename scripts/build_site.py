#!/usr/bin/env python3
"""Build the Sumo Frog web pages (dark "protocol" look) from their sources.

  docs/whitepaper.md   -> docs/whitepaper.html
  docs/mining-guide.md -> docs/mining-guide.html
  (copy below)         -> docs/index.html    (home page)
  (template below)     -> stats/index.html and docs/stats/index.html
  (docs/stats is the GitHub Pages copy, with a public-devnet config; default RPC is public devnet)
  mockups_8bit/v4      -> mascot frog (sumo_frog.png) in docs/, stats/ and assets/
  art/pixy             -> $SUMO token logo and favicons

Fonts (Inter and JetBrains Mono, SIL OFL, Latin subset) are embedded in each page, so every page is one
self-contained file plus its images. Usage: python3 scripts/build_site.py  (needs `markdown`, Pillow)
"""
import argparse
import sys
import base64
import os
import re
import shutil
import subprocess
import tempfile

import markdown
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
V4 = os.path.join(ROOT, "mockups_8bit", "v4")
FONTS = os.path.join(ROOT, "docs", "fonts")


def font_face(family, file, weight):
    data = base64.b64encode(open(os.path.join(FONTS, file), "rb").read()).decode()
    return (f'@font-face {{ font-family:"{family}"; src:url(data:font/woff2;base64,{data}) format("woff2"); '
            f'font-weight:{weight}; font-display:swap; }}')


GITHUB = "https://github.com/LeBongo420/sumofrog"
X_URL = "https://x.com/lebongo420"
ZIP = "downloads/sumo-miner-v0.6.4-devnet.zip"

CSS = """
:root { --bg:#06070b; --bg2:#0c0f17; --panel:#111521; --line:#3a4260; --fg:#f5f7fc; --mute:#c3cadd;
        --teal:#45f0d6; --violet:#b49cff; }
* { box-sizing:border-box; }
html { scroll-behavior:smooth; scroll-padding-top:80px; background:var(--bg); }
body { margin:0; background:var(--bg); color:var(--fg); font:400 17px/1.65 Inter, system-ui, sans-serif; -webkit-font-smoothing:antialiased; }
a { color:var(--teal); text-underline-offset:3px; }
a:hover { color:#fff; }
:focus-visible { outline:3px solid #fff; outline-offset:2px; }
.skip { position:absolute; left:-999px; }
.skip:focus { left:8px; top:8px; background:#fff; color:#000; padding:8px; z-index:99; }
.inner { max-width:1120px; margin:0 auto; padding:0 28px; }
header.site { position:sticky; top:0; z-index:10; background:rgba(6,7,11,.94); backdrop-filter:blur(10px); border-bottom:1px solid var(--line); }
.bar { max-width:1120px; margin:0 auto; padding:12px 28px; display:flex; align-items:center; gap:24px; }
.brand { display:flex; align-items:center; gap:10px; color:var(--fg); text-decoration:none; font-weight:700; letter-spacing:.06em; font-size:15px; white-space:nowrap; }
.brand img { border-radius:50%; }
nav { display:flex; gap:2px; flex:1; flex-wrap:wrap; }
nav a { color:var(--mute); text-decoration:none; font-size:14px; font-weight:500; padding:7px 10px; border-radius:8px; }
nav a:hover { color:#fff; background:#1a2032; }
nav a[aria-current] { color:#fff; background:#1d2438; box-shadow:inset 0 -2px 0 var(--teal); }
.chip { font:600 12px/1 "JetBrains Mono", monospace; letter-spacing:.08em; padding:8px 11px; border:1px solid var(--teal); color:var(--teal); border-radius:999px; white-space:nowrap; }
.hero { padding:56px 0 40px; background:radial-gradient(900px 480px at 85% 0%, rgba(110,90,255,.22), transparent 60%), radial-gradient(700px 400px at 0% 0%, rgba(45,226,200,.12), transparent 60%); }
.hero > .inner:first-child { display:grid; grid-template-columns:1.25fr .75fr; gap:48px; align-items:center; }
.eyebrow { font:600 13px/1 "JetBrains Mono", monospace; letter-spacing:.14em; text-transform:uppercase; color:var(--teal); margin:0 0 18px; }
h1 { font-size:clamp(38px,5.4vw,66px); line-height:1.04; letter-spacing:-.035em; font-weight:700; margin:0 0 22px; color:#fff; }
.lede { font-size:19px; color:var(--mute); max-width:620px; margin:0 0 28px; }
.lede strong { color:#fff; }
.cta-row { display:flex; flex-wrap:wrap; gap:12px; margin:0 0 28px; }
.btn { display:inline-block; padding:13px 20px; border:1px solid var(--line); border-radius:10px; color:#fff; text-decoration:none; font-weight:600; font-size:15px; background:var(--panel); }
.btn:hover { border-color:var(--teal); color:#fff; }
.btn.primary { background:var(--teal); color:#021a17; border-color:var(--teal); }
.btn.primary:hover { background:#7ff7e6; color:#000; }
.notice { display:flex; gap:12px; align-items:baseline; margin:0; padding:12px 14px; border:1px solid var(--violet); border-left:6px solid var(--violet); border-radius:8px; background:#141028; font-size:15px; color:#fff; max-width:640px; }
.tagline { font:700 12px/1 "JetBrains Mono", monospace; letter-spacing:.1em; background:var(--violet); color:#08051a; padding:5px 8px; border-radius:4px; white-space:nowrap; }
.art { display:flex; justify-content:center; }
.art img { width:100%; max-width:340px; height:auto; border-radius:50%; box-shadow:0 0 0 1px var(--line), 0 0 90px rgba(120,100,255,.45), 0 0 160px rgba(45,226,200,.18); image-rendering:pixelated; }
.stats { display:grid; grid-template-columns:repeat(4,1fr); margin:48px 0 0; border:1px solid var(--line); border-radius:14px; background:var(--bg2); overflow:hidden; }
.stats > div { display:flex; flex-direction:column; padding:22px 24px; border-right:1px solid var(--line); }
.stats > div:last-child { border:0; }
.stats dd { margin:0; font:700 26px/1.1 "JetBrains Mono", monospace; color:#fff; }
.stats dt { color:var(--mute); font-size:14px; margin-top:8px; }
section:not(.hero) { padding:72px 0; border-top:1px solid #1b2133; }
h2 { font-size:clamp(28px,3.4vw,40px); line-height:1.12; letter-spacing:-.025em; font-weight:700; margin:0 0 32px; max-width:760px; }
h3 { font-size:19px; margin:0 0 6px; font-weight:650; }
h3.sub { margin:44px 0 14px; font-size:18px; color:var(--teal); }
.steps { list-style:none; margin:0 0 32px; padding:0; display:grid; grid-template-columns:repeat(2,1fr); gap:18px; }
.step { display:flex; gap:16px; padding:24px; border:1px solid var(--line); border-radius:14px; background:var(--panel); }
.step p { margin:0; color:var(--mute); font-size:16px; }
code { font:500 14px "JetBrains Mono", monospace; color:#fff; background:#1d2438; padding:2px 6px; border-radius:5px; word-break:break-word; }
.num { flex:0 0 40px; height:40px; border-radius:50%; background:var(--teal); color:#021a17; font:700 18px/40px "JetBrains Mono", monospace; text-align:center; }
.callout { padding:26px 28px; border:1px solid var(--line); border-radius:14px; background:linear-gradient(135deg,#131a2b,#150f2b); }
.callout p { margin:0 0 14px; color:var(--mute); }
.callout p:last-child { margin:0; }
.callout h3 { color:#fff; margin-bottom:10px; }
.callout.rules { margin-top:24px; border-left:6px solid var(--violet); }
.callout.rules strong { color:#fff; }
.tablewrap { overflow-x:auto; border:1px solid var(--line); border-radius:14px; background:var(--panel); margin:1.2em 0; }
.tablewrap table { margin:0; }
table { border-collapse:collapse; width:100%; font-size:15.5px; }
th, td { padding:14px 18px; text-align:left; border-bottom:1px solid #232b43; vertical-align:top; }
th { font:600 12px "JetBrains Mono", monospace; letter-spacing:.1em; text-transform:uppercase; color:var(--teal); background:#0a0d15; }
tbody tr:last-child > *, table:not(:has(tbody)) tr:last-child > * { border-bottom:0; }
.params th[scope=row] { font:600 15.5px Inter, sans-serif; letter-spacing:0; text-transform:none; color:#fff; white-space:nowrap; background:none; }
td.val { font:700 15px "JetBrains Mono", monospace; color:#fff; white-space:nowrap; }
td { color:var(--mute); }
.sched td:first-child { color:#fff; font-weight:600; }
.sched td { font-family:"JetBrains Mono", monospace; font-size:14.5px; }
.fine { color:var(--mute); font-size:14.5px; max-width:820px; margin:16px 0 0; }
.fair, .links { list-style:none; padding:0; margin:0; display:grid; grid-template-columns:repeat(4,1fr); gap:16px; }
.fair-item { padding:22px; border:1px solid var(--line); border-top:4px solid var(--teal); border-radius:12px; background:var(--panel); }
.fair-item p { margin:0; color:var(--mute); font-size:15px; }
.limits { margin:0; padding-left:22px; color:var(--mute); max-width:860px; }
.limits li { margin:0 0 12px; }
.limits strong { color:#fff; }
.roadmap { list-style:none; padding:0; margin:0 0 0 8px; max-width:860px; border-left:2px solid var(--line); }
.rm { display:flex; gap:16px; align-items:baseline; padding:0 0 22px 28px; position:relative; }
.rm::before { content:""; position:absolute; left:-9px; top:6px; width:16px; height:16px; border-radius:50%; background:var(--bg); border:3px solid var(--mute); }
.rm.done::before { background:var(--teal); border-color:var(--teal); }
.status { flex:0 0 84px; font:700 12px/1 "JetBrains Mono", monospace; letter-spacing:.08em; text-transform:uppercase; padding:6px 0; text-align:center; border-radius:4px; }
.done .status { background:var(--teal); color:#021a17; }
.planned .status { border:1px solid var(--mute); color:#fff; }
.links a { display:block; padding:20px 22px; border:1px solid var(--line); border-radius:12px; background:var(--panel); text-decoration:none; color:#fff; height:100%; }
.links a:hover { border-color:var(--teal); }
.links strong { display:block; font-size:17px; }
.links span { color:var(--mute); font-size:14.5px; }
.about { margin:28px 0 0; color:var(--mute); max-width:760px; }
footer.site { border-top:1px solid var(--line); background:var(--bg2); padding:44px 0 56px; }
.notice.big { display:block; max-width:none; font-size:16px; padding:18px 22px; }
.notice.big p { margin:10px 0 0; color:#fff; }
.made { color:var(--mute); font-size:14px; margin:22px 0 0; }
.page-hero { padding:48px 0 32px; }
.page-hero > .inner:first-child { display:block; }
.page-hero h1 { font-size:clamp(34px,4.6vw,54px); }
.page-hero .lede { margin-bottom:22px; }
section.doc { padding:48px 0 72px; border-top:1px solid #1b2133; }
.prose { max-width:820px; }
.prose h1 { font-size:clamp(32px,4.2vw,46px); margin:0 0 12px; }
.prose h2 { font-size:26px; margin:44px 0 14px; padding-top:20px; border-top:1px solid var(--line); }
.prose h1 + h3, .prose h1 + h2 { border:0; padding-top:0; }
.prose > h2:first-child { border:0; margin-top:0; padding:0; }
.prose h3 { font-size:19px; color:var(--teal); margin:0 0 18px; }
.prose p, .prose li { color:var(--mute); }
.prose strong { color:#fff; }
.prose li { margin:7px 0; }
.prose code { word-break:break-all; }
.prose img { max-width:100%; height:auto; border:1px solid var(--line); border-radius:10px; margin:8px 0; }
.prose blockquote { margin:1.4em 0; padding:14px 18px; border:1px solid var(--violet); border-left:6px solid var(--violet); border-radius:8px; background:#141028; }
.prose blockquote p { margin:0; color:#fff; }
.prose hr { display:none; }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:14px; margin:0 0 36px; }
.card { padding:16px 18px; background:var(--panel); border:1px solid var(--line); border-radius:12px; color:var(--mute); font:600 12px/1.4 "JetBrains Mono", monospace; letter-spacing:.08em; }
.card b { display:block; margin-top:8px; font:700 22px/1.2 "JetBrains Mono", monospace; letter-spacing:0; color:#fff; }
.card.hi { border:1px solid var(--teal); border-left:6px solid var(--teal); }
.card.hi b { font-size:26px; color:var(--teal); }
#err:not(:empty) { padding:12px 16px; background:#fff; color:#000; border-radius:8px; margin:0 0 24px; font-weight:600; }
#err:not(:empty)::before { content:"!! "; font-weight:700; }
.topmsg:not(:empty) { padding:12px 16px; background:#fff; color:#000; border:2px solid #000; border-radius:8px; margin:0 0 16px; font-weight:600; }
.topmsg:not(:empty)::before { content:"Note: "; font-weight:700; }
.live h2 { font-size:24px; margin:36px 0 14px; }
.live .tablewrap td:first-child { font-family:"JetBrains Mono", monospace; }
@media (max-width:860px) {
  .hero > .inner:first-child { grid-template-columns:1fr; }
  .art { order:-1; justify-content:flex-start; }
  .art img { max-width:150px; }
  .hero { padding:36px 0 24px; }
  .stats { grid-template-columns:1fr 1fr; margin-top:36px; }
  .stats > div:nth-child(2) { border-right:0; }
  .stats > div:nth-child(-n+2) { border-bottom:1px solid var(--line); }
  .steps, .fair, .links { grid-template-columns:1fr; }
  .bar { flex-wrap:wrap; gap:10px 16px; padding:10px 18px; }
  nav { order:3; flex-basis:100%; gap:0; }
  nav a { padding:7px 8px; font-size:13.5px; }
  .inner { padding:0 18px; }
  section:not(.hero) { padding:48px 0; }
  .rm { flex-wrap:wrap; gap:6px 14px; }
  .stats dd { font-size:21px; }
  .stats > div { padding:16px; }
  .notice { flex-direction:column; gap:8px; }
  th, td { padding:12px 14px; }
}
"""

# ---- shared copy (one place, used by every page) ----
HERO_H1 = "Fair-launch proof-of-work mining on Solana."
HERO_PITCH = ("Sumo Frog (<strong>$SUMO</strong>) is a proof-of-work token that follows Bitcoin's model. "
              "Anyone can mine it on an ordinary Windows PC. There is no premine, no token sale and no team "
              "allocation, and the supply is capped at 21 million.")
NOTICE_SHORT = ("Currently on Solana devnet, a public test network. Test SUMO has no monetary value and is not an investment.")
NOTICE_LONG = ("$SUMO currently runs on <strong>Solana devnet</strong>, a public test network. Test SUMO has "
               "<strong>no monetary value</strong>, cannot be bought or sold, and will never carry over to any later "
               "network. Devnet can be reset. Nothing on this site is an investment offer or financial advice.")
STATS_STRIP = [("21,000,000", "Maximum supply"), ("20 SUMO", "Reward per block, halving yearly"),
               ("60 s", "Target block time"), ("None", "Premine or creator allocation")]
STEPS = [
    ("The program sets a challenge",
     "The Solana program holds one 32-byte challenge. Every miner works on the same one."),
    ("Miners make guesses",
     "A miner tries guess #1, guess #2 and so on, hashing <code>sha256(challenge ‖ reward address ‖ guess #)</code> each time. "
     "The reward address is inside the hash, so a winning guess only pays the address it was found for."),
    ("The first valid answer wins the block",
     "When a hash comes in at or below the current target, the miner sends it to the program. The program repeats the "
     "hash itself, mints the block reward and sets a new challenge. Each answer works exactly once."),
    ("Difficulty adjusts itself",
     "The program aims for one block every 60 seconds. Every 10 blocks it compares the real time taken with the plan and "
     "moves the target, by at most 4× per step, as in Bitcoin. Nobody sets difficulty by hand."),
]
MINER = ("The desktop miner does the guessing for you. Download it, double-click <strong>SUMO Frog.bat</strong>, get free "
         "test SOL for network fees from the Solana devnet faucet, and press <strong>1</strong>. The mining guide takes about "
         "five minutes. The miner only ever uses a public payout address and refuses seed phrases and private keys.")
TOKEN_ROWS = [
    ("Maximum supply", "21,000,000 SUMO", "9 decimal places. The program checks the cap on every block, and the final block is trimmed so the cap is met exactly."),
    ("Block reward", "20 SUMO", "Halves every 525,600 blocks: 20, 10, 5, 2.5 and so on."),
    ("Halving", "Every 525,600 blocks", "About once a year at 60-second blocks (365 days)."),
    ("Block time", "60 seconds (target)", "Retargets every 10 blocks, by at most 4× per step."),
    ("Starting difficulty", "28 bits", "About 268 million guesses per block on average."),
    ("Premine", "None", "The program mints nothing at setup. Every SUMO comes from a solved block."),
    ("Creator liquidity", "None", "The creator will not create or fund a trading pool."),
    ("When mining ends", "About 9.8 years", "At 60-second blocks, around block 5,141,088. The cap cuts in during year 10."),
]
SCHEDULE = [("1", "20 SUMO", "10,513,020"), ("2", "10 SUMO", "15,769,020"), ("3", "5 SUMO", "18,397,020"),
            ("4", "2.5 SUMO", "19,711,020"), ("5", "1.25 SUMO", "20,368,020"),
            ("6 to 9", "0.625 down to 0.078 SUMO", "20,983,957.5"),
            ("10", "0.039 SUMO", "21,000,000 (cap reached, mining ends)")]
SCHEDULE_NOTE = ("Year 1 includes the first 34 blocks on the test network, which paid 50 SUMO each (1,700 SUMO) under earlier draft rules. "
                 "If blocks come faster or slower than planned, difficulty pulls them back towards 60 seconds and the years stretch or shrink with them.")
RULES_NOTE = ("<strong>Who can change the rules.</strong> While testing continues the program is upgradeable, so mistakes can be fixed. "
              "In that period the upgrade key holder can lower the block reward or shorten the halving interval, but can never raise the reward, "
              "lengthen the interval or pass the 21 million cap. After the first halving the schedule is frozen. "
              "Once testing is complete, the upgrade key will be given up on the launch network, and after that nobody, including the creator, can change the program.")
FAIR = [
    ("No premine", "No SUMO exists before the first block. The creator starts at zero, like everyone else."),
    ("No sale, no allocation", "There is no token sale, no team share and no fees to the creator."),
    ("No creator liquidity", "The creator will not fund a trading pool. If others ever make a market, that is their own decision and risk."),
    ("Open code", "The program, miner and tests are public on GitHub, and the rules are written out in the whitepaper."),
]
LIMITS = [
    "<strong>CPU-mineable, not CPU-only.</strong> SHA-256 runs much faster on graphics cards and specialised chips. Nothing in the rules stops that.",
    "<strong>Not professionally audited.</strong> The code has automated tests, including random-input testing, and has been reviewed with AI tools, but it has had no paid professional audit. Bugs found after the upgrade key is given up cannot be fixed.",
    "<strong>Depends on Solana.</strong> Solana could change, stall or censor transactions. Sumo Frog has no control over that.",
    "<strong>No claims about value.</strong> SUMO is not an investment. The whitepaper makes no claim about price, value or returns.",
]
DONE = [
    "Program live on Solana devnet, with automated tests including random-input testing",
    "Windows desktop miner (v0.6.4) with payout address and withdraw",
    "Whitepaper, mining guide and a public devnet stats page",
    "Yearly halving schedule: 20 SUMO per block, halving every 525,600 blocks",
    "Token name and logo on-chain on devnet (live, and still editable)",
]
PLANNED = [
    "Decide whether to lock the name and logo at launch",
    "More testing and fixes on devnet",
    "Give up the upgrade key once testing is complete, so the rules can no longer change",
]
ROADMAP_NOTE = "No dates are set. This roadmap makes no claim about price, value or returns."
ABOUT = (f'Sumo Frog is made by <a href="{X_URL}">lebongo420</a>. There is no company. There are no official Sumo Frog '
         "social media accounts, so any other account claiming to speak for the project is not official.")
GUIDE_H1 = "How to mine"
GUIDE_SUB = "A step-by-step guide to the devnet test miner. It takes about five minutes and there is nothing to edit."


def _li(xs):
    return "".join(f"<li>{x}</li>" for x in xs)


def site_nav(prefix, stats_href, current):
    """Top navigation. prefix is where index.html lives relative to the page ('' , '../' or '../docs/')."""
    items = [("Home", prefix + "index.html", "home"), ("How it works", prefix + "index.html#how", ""),
             ("Tokenomics", prefix + "index.html#tokenomics", ""), ("Roadmap", prefix + "index.html#roadmap", ""),
             ("Guide", prefix + "mining-guide.html", "guide"), ("Whitepaper", prefix + "whitepaper.html", "paper"),
             ("Stats", stats_href, "stats")]
    return "".join(f'<a href="{h}"{" aria-current=page" if k and k == current else ""}>{n}</a>' for n, h, k in items)


def page(title, nav, body, foot="", script="", css_extra=""):
    fonts = (font_face("Inter", "Inter-latin.woff2", "400 700") + "\n"
             + font_face("JetBrains Mono", "JetBrainsMono-latin.woff2", "400 700"))
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title>
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<style>{fonts}
{CSS}{css_extra}</style></head>
<body><a class="skip" href="#main">Skip to content</a>
<header class="site"><div class="bar"><a class="brand" href="{nav[0]}"><img src="sumo_logo.png" alt="$SUMO logo: a navy coin with a cream sumo belt knot" width="40" height="40"><span>SUMO FROG</span></a>
<nav aria-label="Main">{nav[1]}</nav><span class="chip">DEVNET</span></div></header>
<main id="main">
{body}
</main>
<footer class="site"><div class="inner"><div class="notice big" role="note"><strong class="tagline">NOTICE</strong><p>{NOTICE_LONG}</p></div>
<p class="made">{foot}Author: lebongo420 · <a href="{X_URL}">@lebongo420</a> · <a href="{GITHUB}">GitHub</a> · Coin logo by Pixy</p></div></footer>
{script}</body></html>
"""


def docs_page(title, current, body, foot="", script="", css_extra=""):
    return page(title, ("index.html", site_nav("", "stats/", current)), body, foot, script, css_extra)


def wrap_tables(html):
    return html.replace("<table>", '<div class="tablewrap"><table>').replace("</table>", "</table></div>")


def md_html(src):
    return wrap_tables(markdown.markdown(open(os.path.join(ROOT, "docs", src), encoding="utf-8").read(), extensions=["tables"]))


def whitepaper_page():
    main_html = (
        '<main class="page-wrap" id="main">'
        '<div class="doc-card"><div class="prose">' + md_html("whitepaper.md") + '</div></div>'
        '<p class="notice mobile-notice" role="note"><strong>Devnet</strong> Test $SUMO has no monetary value.</p>'
        '<p class="mobile-credit">Author: lebongo420 · Coin logo by Pixy</p>'
        '</main>'
    )
    html = app_shell("Whitepaper · Sumo Frog ($SUMO)", "whitepaper", main_html)
    open(os.path.join(ROOT, "docs", "whitepaper.html"), "w", encoding="utf-8").write(html)
    print("wrote docs/whitepaper.html")


def guide_page():
    md = open(os.path.join(ROOT, "docs", "mining-guide.md"), encoding="utf-8").read()
    # The page title, subtitle and notice are re-written in the page head, so drop the markdown's own.
    md = re.sub(r"\A# .*\n+\*.*\*\n+", "", md, count=1)
    md = re.sub(r"\A> .*\n", "", md, count=1)
    assert not md.startswith(("#", ">", "*")) or md.startswith("## "), "guide markdown head changed; update guide_page()"
    inner = wrap_tables(markdown.markdown(md, extensions=["tables"]))
    main_html = (
        f'<main class="page-wrap" id="main">'
        f'<div class="page-head"><h1>{GUIDE_H1}</h1></div>'
        '<div class="doc-card"><div class="prose">'
        '<h2>Mine in your browser</h2>'
        '<ol>'
        '<li>Switch your wallet to devnet or testnet mode.</li>'
        '<li>Press <strong>Connect</strong> and choose your wallet.</li>'
        '<li>Get free devnet SOL from the <a href="https://faucet.solana.com" target="_blank" rel="noopener noreferrer">Solana faucet</a>.</li>'
        '<li>Press <strong>Start mining</strong> and approve each block you win in your wallet.</li>'
        '</ol>'
        "<p>On a phone, open this site inside your wallet app's browser.</p>"
        '<p class="page-actions"><a class="dl-btn" href="index.html">Go to Mine</a></p>'
        '</div></div>'
        '<details class="doc-card desktop-guide"><summary>Desktop miner for Windows (advanced)</summary>'
        f'<div class="page-actions"><a class="dl-btn secondary" href="{ZIP}">Download desktop miner v0.6.4 (devnet)</a></div>'
        f'<div class="prose desktop-guide-body">{inner}</div></details>'
        '<p class="notice mobile-notice" role="note"><strong>Devnet</strong> Test $SUMO has no monetary value.</p>'
        '<p class="mobile-credit">Author: lebongo420 · Coin logo by Pixy</p>'
        '</main>'
    )
    html = app_shell("Mining guide · Sumo Frog ($SUMO)", "guide", main_html)
    open(os.path.join(ROOT, "docs", "mining-guide.html"), "w", encoding="utf-8").write(html)
    print("wrote docs/mining-guide.html")


def home_body():
    stats = "".join(f'<div><dd>{a}</dd><dt>{b}</dt></div>' for a, b in STATS_STRIP)
    steps = "".join(f'<li class="step"><span class="num" aria-hidden="true">{i}</span><div><h3>{t}</h3><p>{d}</p></div></li>'
                    for i, (t, d) in enumerate(STEPS, 1))
    rows = "".join(f"<tr><th scope=row>{a}</th><td class=val>{b}</td><td>{c}</td></tr>" for a, b, c in TOKEN_ROWS)
    sched = "".join(f"<tr><td>{a}</td><td>{b}</td><td>{c}</td></tr>" for a, b, c in SCHEDULE)
    fair = "".join(f'<li class="fair-item"><h3>{t}</h3><p>{d}</p></li>' for t, d in FAIR)
    done = "".join(f'<li class="rm done"><span class="status">Done</span><span>{x}</span></li>' for x in DONE)
    plan = "".join(f'<li class="rm planned"><span class="status">Planned</span><span>{x}</span></li>' for x in PLANNED)
    return f"""<section class="hero"><div class="inner"><div class="copy"><p class="eyebrow">Sumo Frog · $SUMO</p><h1>{HERO_H1}</h1>
<p class="lede">{HERO_PITCH}</p>
<p class="cta-row"><a class="btn primary" href="mining-guide.html">Mine on devnet</a> <a class="btn" href="whitepaper.html">Read the whitepaper</a> <a class="btn" href="{GITHUB}">View source</a></p>
<p class="notice" role="note"><strong class="tagline">DEVNET ONLY</strong> <span>{NOTICE_SHORT}</span></p></div>
<div class="art"><img src="sumo_logo.png" alt="" width="256" height="256"></div></div>
<div class="inner"><dl class="stats">{stats}</dl></div></section>

<section id="how"><div class="inner"><p class="eyebrow">How it works</p><h2>Mined by anyone, checked by the program</h2>
<ol class="steps">{steps}</ol>
<div class="callout"><h3>Mine with the desktop miner</h3><p>{MINER}</p>
<p class="cta-row"><a class="btn primary" href="mining-guide.html">Open the mining guide</a> <a class="btn" href="{ZIP}">Download miner v0.6.4 (devnet)</a></p></div></div></section>

<section id="tokenomics"><div class="inner"><p class="eyebrow">Tokenomics</p><h2>21 million cap. A fixed, published schedule.</h2>
<div class="tablewrap"><table class="params"><thead><tr><th>Parameter</th><th>Value</th><th>Detail</th></tr></thead><tbody>{rows}</tbody></table></div>
<h3 class="sub">Emission schedule</h3>
<div class="tablewrap"><table class="sched"><thead><tr><th>Year</th><th>Reward per block</th><th>Total mined by end of year</th></tr></thead><tbody>{sched}</tbody></table></div>
<p class="fine">{SCHEDULE_NOTE}</p>
<div class="callout rules"><p>{RULES_NOTE}</p></div></div></section>

<section id="fair"><div class="inner"><p class="eyebrow">Fair launch</p><h2>No insiders. Same start for everyone.</h2>
<ul class="fair">{fair}</ul>
<h3 class="sub">Known limits</h3><ul class="limits">{_li(LIMITS)}</ul></div></section>

<section id="roadmap"><div class="inner"><p class="eyebrow">Roadmap</p><h2>Where it is and what is planned</h2>
<ul class="roadmap">{done}{plan}</ul><p class="fine">{ROADMAP_NOTE}</p></div></section>

<section id="links"><div class="inner"><p class="eyebrow">Read and verify</p><h2>Source, rules and guide</h2>
<ul class="links">
<li><a href="{GITHUB}"><strong>GitHub</strong><span>Program, miner and tests</span></a></li>
<li><a href="whitepaper.html"><strong>Whitepaper</strong><span>The full rules</span></a></li>
<li><a href="mining-guide.html"><strong>Mining guide</strong><span>Run the devnet miner</span></a></li>
<li><a href="stats/"><strong>Stats</strong><span>Live blocks, reward and top miners (reads public devnet)</span></a></li>
</ul><p class="about">{ABOUT}</p></div></section>"""


def home_page():
    # Front page is now the Option B mining screen, generated by scripts/gen_mine_page.py.
    mine_page()


STATS_BODY = """<main class="page-wrap" id="main">
<div class="page-head">
  <h1>Stats</h1>
  <p class="page-sub">Blocks, reward, difficulty and top miners, read straight from the public network every 20 seconds.</p>
  <span class="net-pill">Network: <span id="net">...</span></span>
</div>
<p id="err" class="err-box" role="alert"></p>
<div class="stats-grid" id="cards"></div>
<section class="section-card" aria-labelledby="top-h">
  <h2 id="top-h">Top miners</h2>
  <p id="topmsg" class="topmsg" role="status"></p>
  <div class="tablewrap" id="topwrap"><table id="top"><tr><th>#</th><th>WALLET</th><th>SUMO</th></tr></table></div>
</section>
<section class="section-card" aria-labelledby="recent-h">
  <h2 id="recent-h">Recent activity</h2>
  <div class="tablewrap"><table id="recent"><tr><th>WHEN</th><th>TRANSACTION</th></tr></table></div>
</section>
<p class="stats-foot">Program <a id="plink" target="_blank" rel="noopener noreferrer"></a> · Mint <a id="mlink" target="_blank" rel="noopener noreferrer"></a> · refreshes every 20s</p>
<p class="notice mobile-notice" role="note"><strong>Devnet</strong> Test $SUMO has no monetary value.</p>
<p class="mobile-credit">Author: lebongo420 · Coin logo by Pixy</p>
</main>
"""

STATS_SCRIPT = """
<script src="stats.js"></script>
<script>
const qs = new URLSearchParams(location.search);
// One setting: SUMO.network is "devnet" (default) or "private" (retired private test gateway).
// Public site and local files: use the public devnet RPC from the config.
// The old private gateway on port 8080 is retired; if this page is ever opened there, use that origin.
function defaultRpc() {
  const net = String(SUMO.network || "devnet").toLowerCase();
  if (net === "devnet" || net === "public-devnet") return SUMO.devnet_rpc;
  if (location.protocol === "http:" && location.port === "8080") return location.origin;
  return SUMO.rpc || SUMO.devnet_rpc;
}
const RPC = qs.get("rpc") || defaultRpc();
const isDevnet = RPC.includes("devnet.solana.com");
const isLocal = RPC.includes("127.0.0.1") || RPC.includes("localhost");
document.getElementById("net").textContent = isDevnet ? "Solana devnet" : isLocal ? "local test validator" : "private Sumo test network";
const cl = isLocal ? "custom&customUrl=" + encodeURIComponent(RPC) : "devnet";
// The public explorer can't read the private network, so links only appear on devnet/local.
const ex = (kind, id) => (isDevnet || isLocal) ? `https://explorer.solana.com/${kind}/${id}?cluster=${cl}` : null;
const link = (url, text) => url ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>` : text;
const short = (s) => s.slice(0, 4) + "..." + s.slice(-4);
const fmt = (n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
for (const [id, addr] of [["plink", SUMO.program_id], ["mlink", SUMO.mint]]) {
  const a = document.getElementById(id); const u = ex("address", addr); if (u) a.href = u; a.textContent = short(addr);
}
// "12 min ago", "5 hours ago", or "31 days ago (20 Nov 2026)" for anything a day or older.
function formatLastBlock(lastSolveTs, blocksMined, nowMs = Date.now()) {
  if (!(blocksMined > 0n)) return "none yet";
  const ts = Number(lastSolveTs);
  const ago = Math.max(0, Math.round(nowMs / 1000 - ts));
  if (ago < 60) return ago + "s ago";
  if (ago < 3600) return Math.min(59, Math.round(ago / 60)) + " min ago";
  if (ago < 86400) { const h = Math.floor(ago / 3600); return h + (h === 1 ? " hour ago" : " hours ago"); }
  const d = Math.floor(ago / 86400);
  const date = new Date(ts * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
  return d + (d === 1 ? " day ago" : " days ago") + " (" + date + ")";
}
async function refresh() {
  try {
    const { config: c, top, recent } = await loadStats(RPC, SUMO);
    const nextHalving = (c.blocksMined / c.halvingInterval + 1n) * c.halvingInterval;
    const cards = [
      ["BLOCKS MINED", fmt(c.blocksMined), true],
      ["BLOCK REWARD", fmt(Number(c.nextReward) / 1e9) + " SUMO", true],
      ["HALVING IN", fmt(nextHalving - c.blocksMined) + " blocks"],
      ["DIFFICULTY", c.difficultyBits.toFixed(2) + " bits"],
      ["GUESSES PER BLOCK", "~" + fmt(2 ** c.difficultyBits / 1e6) + "M"],
      ["SUPPLY", fmt(Number(c.totalMinted) / 1e9) + " / " + fmt(Number(c.maxSupply) / 1e9)],
      ["LAST BLOCK", formatLastBlock(c.lastSolveTs, c.blocksMined)],
      ["TARGET BLOCK TIME", c.targetBlockTime + "s"],
    ];
    document.getElementById("cards").innerHTML = cards.map(([k, v, hi]) => `<div class="card${hi ? " hi" : ""}">${k}<b>${v}</b></div>`).join("");
    // Top miners is loaded separately: if it is rate-limited or fails, the main stats above still show.
    const topmsg = document.getElementById("topmsg");
    const topwrap = document.getElementById("topwrap");
    if (top) {
      document.getElementById("top").innerHTML = "<tr><th>#</th><th>WALLET</th><th>SUMO</th></tr>" +
        top.map((t, i) => `<tr><td>${i + 1}</td><td>${link(ex("address", t.owner), `<code>${short(t.owner)}</code>`)}</td><td>${fmt(t.amount)}</td></tr>`).join("");
      topmsg.textContent = "";
      topwrap.hidden = false;
    } else {
      topmsg.textContent = "Top miners list is temporarily unavailable (Solana's public devnet connection may be rate-limiting it). The stats above are up to date. Try refreshing in a moment.";
      topwrap.hidden = true;
    }
    document.getElementById("recent").innerHTML = "<tr><th>WHEN</th><th>TRANSACTION</th></tr>" +
      recent.map((r) => `<tr><td>${r.time ? new Date(r.time * 1000).toLocaleString("en-GB") : "?"}</td><td>${link(ex("tx", r.sig), `<code>${short(r.sig)}</code>`)}</td></tr>`).join("");
    document.getElementById("err").textContent = "";
  } catch (e) { document.getElementById("err").textContent = e.message; }
}
refresh(); setInterval(refresh, 20000);
</script>
"""


def stats_page():
    local_html = app_shell("Stats · Sumo Frog ($SUMO)", "stats", STATS_BODY, prefix="../docs/", stats_href="./", extra_scripts=STATS_SCRIPT)
    pages_html = app_shell("Stats · Sumo Frog ($SUMO)", "stats", STATS_BODY, prefix="../", stats_href="./", extra_scripts=STATS_SCRIPT)
    open(os.path.join(ROOT, "stats", "index.html"), "w", encoding="utf-8").write(local_html)
    publish_docs_stats(pages_html)
    print("wrote stats/index.html and docs/stats/index.html")


def images():
    pixy = os.path.join(ROOT, "art", "pixy")
    frog = Image.open(os.path.join(V4, "sumo_frog_512.png")).convert("RGBA")
    # Pixy's $SUMO token: favicon and small logo.
    # The frog stays the mascot (headers + sumo_frog.png). The token picture is
    # Pixy's belt-knot coin (sumo_logo.png), copied from token_256 below.
    token_256 = os.path.join(pixy, "token_256.png")
    token_32 = os.path.join(pixy, "token_32.png")
    token_16 = os.path.join(pixy, "token_16.png")
    frog_icon = Image.open(os.path.join(pixy, "frog_icon.png")).convert("RGBA")
    touch = frog_icon.resize((180, 180), Image.Resampling.NEAREST)
    for d in ("docs", "stats"):
        dest = os.path.join(ROOT, d)
        shutil.copy(token_256, os.path.join(dest, "sumo_logo.png"))
        shutil.copy(token_32, os.path.join(dest, "favicon-32.png"))
        shutil.copy(token_16, os.path.join(dest, "favicon-16.png"))
        frog_icon.save(os.path.join(dest, "sumo_frog_icon.png"), optimize=True)
        touch.save(os.path.join(dest, "apple-touch-icon.png"), optimize=True)
    # Mascot frog still served at docs/sumo_frog.png (copies in stats/ and assets/ too).
    # Other pages may use it. Token metadata picture is docs/sumo_logo.png, not this file.
    meta = Image.new("RGBA", (512, 512), (14, 16, 48, 255))
    meta.alpha_composite(frog)
    meta.convert("RGB").save(os.path.join(ROOT, "stats", "sumo_frog.png"), optimize=True)
    shutil.copy(os.path.join(ROOT, "stats", "sumo_frog.png"), os.path.join(ROOT, "assets", "sumo_frog.png"))
    shutil.copy(os.path.join(ROOT, "stats", "sumo_frog.png"), os.path.join(ROOT, "docs", "sumo_frog.png"))
    print("wrote token logo and mascot frog images")



# ---- public-site publish guard ----
# Never copy the real stats/sumo_config.js (it may hold the private server address).
# Publish only a public-devnet stats config (never the gitignored live file).
# Only tracked files are copied (never gitignored working-tree copies).
EXAMPLE_STATS = os.path.join(ROOT, "stats", "sumo_config.example.js")
LIVE_STATS = os.path.join(ROOT, "stats", "sumo_config.js")
LIVE_STATS_DIR = os.path.join(ROOT, "stats")
LIVE_DOCS_DIR = os.path.join(ROOT, "docs")
PAGES_STATS_DIR = os.path.join(ROOT, "docs", "stats")
IPV4 = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
DEVNET_HOST = "api.devnet.solana.com"
# Web files copied into a publish folder. Source markdown, fonts and screens stay out.
DOCS_PUBLISH = (
    "index.html", "mining-guide.html", "whitepaper.html", "roadmap.html", "app.css", "wallet-page.js",
    "sumo_logo.png", "sumo_frog_icon.png", "sumo_frog.png",
    "favicon-16.png", "favicon-32.png", "apple-touch-icon.png",
    "metadata.json",
)
STATS_PUBLISH = (
    "index.html", "stats.js", "sumo_logo.png", "sumo_frog_icon.png",
    "sumo_frog.png", "favicon-16.png", "favicon-32.png", "apple-touch-icon.png",
)
# Files copied into docs/stats/ (the GitHub Pages copy). sumo_config.js is written
# separately from the example, never from the gitignored live stats/sumo_config.js.
STATS_ASSET_FILES = tuple(n for n in STATS_PUBLISH if n != "index.html")
# Hidden browser-miner test page (unlinked from homepage). Copied as docs/mine/* when staging.
MINE_PUBLISH = (
    "index.html", "mine.js", "worker.js", "sha256.js", "solana.js", "blocks.js", "wallet-connect.js",
)



def is_same_or_inside(path, parent):
    """True if path is parent, or a file/folder inside parent, after resolving symlinks."""
    path = os.path.realpath(path)
    parent = os.path.realpath(parent)
    try:
        return os.path.commonpath([path, parent]) == parent
    except ValueError:
        return False


def refuse_live_publish_dest(dest, what="publish folder"):
    """Refuse a destination that is, or is inside, the live stats/ or docs/ trees (or ROOT)."""
    dest_real = os.path.realpath(os.path.abspath(dest))
    root_real = os.path.realpath(ROOT)
    if dest_real == root_real or is_same_or_inside(dest_real, LIVE_STATS_DIR) or is_same_or_inside(dest_real, LIVE_DOCS_DIR):
        raise SystemExit(f"refusing to write a {what} into the live stats/ or docs/ tree")
    return dest_real


def refuse_occupied_or_linked(dest):
    """Refuse a publish folder that is a symlink, is not a folder, is non-empty, or contains a symlink."""
    dest = os.path.abspath(dest)
    if os.path.lexists(dest):
        if os.path.islink(dest):
            raise SystemExit("refusing to write a public site into a symlink")
        if not os.path.isdir(dest):
            raise SystemExit("refusing to write a public site: destination is not a folder")
        for dirpath, dirnames, filenames in os.walk(dest, followlinks=False):
            for name in dirnames + filenames:
                if os.path.islink(os.path.join(dirpath, name)):
                    raise SystemExit("refusing to write a public site into a folder that contains a symlink")
            if dirnames or filenames:
                raise SystemExit("refusing to write a public site into a non-empty folder")
    return dest


def write_file_atomic(dest, data):
    """Write text or bytes to dest via a temp file and os.replace (replaces a dest symlink, does not follow it)."""
    dest = os.path.abspath(dest)
    parent = os.path.dirname(dest)
    os.makedirs(parent, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-publish-", dir=parent)
    try:
        if isinstance(data, str):
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(data)
                fh.flush()
                os.fsync(fh.fileno())
        else:
            with os.fdopen(fd, "wb") as fh:
                fh.write(data)
                fh.flush()
                os.fsync(fh.fileno())
        # mkstemp creates mode 600; the web server user needs to read the published file.
        os.chmod(tmp, 0o644)
        os.replace(tmp, dest)
        tmp = None
    finally:
        if tmp is not None:
            try:
                os.unlink(tmp)
            except OSError:
                pass
    return dest


def copy_file_atomic(src, dest):
    """Copy a file to dest via a temp file and os.replace (replaces a dest symlink, does not follow it)."""
    dest = os.path.abspath(dest)
    parent = os.path.dirname(dest)
    os.makedirs(parent, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-publish-", dir=parent)
    os.close(fd)
    try:
        shutil.copy2(src, tmp)
        os.replace(tmp, dest)
        tmp = None
    finally:
        if tmp is not None:
            try:
                os.unlink(tmp)
            except OSError:
                pass
    return dest


def require_tracked(relpath):
    """Refuse to publish a path that is not a tracked git file (blocks ignored configs)."""
    r = subprocess.run(
        ["git", "-C", ROOT, "ls-files", "--error-unmatch", "--", relpath],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    if r.returncode != 0:
        raise SystemExit(f"refusing to publish untracked file: {relpath}")
    return os.path.join(ROOT, relpath)


def stats_config_is_publishable(text):
    """True only for a config that talks to public devnet alone (no raw IPv4, no :8080)."""
    if IPV4.search(text):
        return False
    if ":8080" in text or "YOUR_SERVER" in text:
        return False
    urls = [u.rstrip('",;') for u in re.findall(r'https?://\S+', text)]
    if not urls:
        return False
    return all(DEVNET_HOST in u for u in urls)


def publishable_stats_config(kind="devnet"):
    """Build a stats config from the example file only — never from stats/sumo_config.js."""
    text = open(require_tracked(os.path.join("stats", "sumo_config.example.js")), encoding="utf-8").read()
    if kind not in ("example", "devnet"):
        raise SystemExit('stats network must be "example" or "devnet"')
    # The tracked example is public devnet. "example" and "devnet" both publish that file.
    # If an older private example is still in the tree, rewrite it to devnet.
    out = text
    out = out.replace('"network": "private"', '"network": "devnet"', 1)
    out = out.replace('"rpc": "http://YOUR_SERVER:8080"', f'"rpc": "https://{DEVNET_HOST}"', 1)
    if not stats_config_is_publishable(out):
        raise SystemExit("refusing to publish a stats config that is not a public-devnet setting")
    return out


def publish_docs_stats(html):
    """Write the public-devnet stats page into docs/stats/ for GitHub Pages.

    Pages serves the docs/ folder, so this is https://lebongo420.github.io/sumofrog/stats/.
    The config is built from the tracked example only — never from the gitignored
    live stats/sumo_config.js — and is refused if it is not a public-devnet setting.
    """
    dest_dir = os.path.abspath(PAGES_STATS_DIR)
    dest_cfg = os.path.join(dest_dir, "sumo_config.js")
    if os.path.isfile(LIVE_STATS):
        try:
            if os.path.lexists(dest_cfg) and os.path.samefile(dest_cfg, LIVE_STATS):
                raise SystemExit("refusing to overwrite the real stats/sumo_config.js")
        except OSError:
            pass
    if os.path.islink(dest_dir) or os.path.islink(dest_cfg):
        raise SystemExit("refusing to write docs/stats through a symlink")
    os.makedirs(dest_dir, exist_ok=True)
    write_file_atomic(os.path.join(dest_dir, "index.html"), html)
    for name in STATS_ASSET_FILES:
        if name == "sumo_config.js":
            raise SystemExit("internal error: live stats config must not be in the asset list")
        src = os.path.join(LIVE_STATS_DIR, name)
        if not os.path.isfile(src):
            raise SystemExit(f"missing stats/{name}")
        # Copy from the tracked sibling in stats/, never sumo_config.js.
        if os.path.abspath(src) == os.path.abspath(LIVE_STATS):
            raise SystemExit("internal error: refused to copy the live stats config")
        shutil.copy2(src, os.path.join(dest_dir, name))
    cfg = publishable_stats_config("devnet")
    if not stats_config_is_publishable(cfg):
        raise SystemExit("refusing to write a docs/stats config that is not a public-devnet setting")
    if "api.devnet.solana.com" not in cfg:
        raise SystemExit("docs/stats config must use public devnet")
    write_file_atomic(dest_cfg, cfg)
    if os.path.isfile(LIVE_STATS):
        try:
            if os.path.samefile(dest_cfg, LIVE_STATS):
                raise SystemExit("publish guard failed: docs/stats config is the live file")
        except OSError:
            pass


def write_publishable_stats_config(dest_dir, kind="devnet"):
    refuse_live_publish_dest(dest_dir, "published config")
    dest_dir = os.path.abspath(dest_dir)
    dest = os.path.join(dest_dir, "sumo_config.js")
    if os.path.isfile(LIVE_STATS) and os.path.isfile(dest):
        try:
            if os.path.samefile(dest, LIVE_STATS):
                raise SystemExit("refusing to overwrite the real stats/sumo_config.js")
        except OSError:
            pass
    os.makedirs(dest_dir, exist_ok=True)
    # dest was already refused if it is inside the live stats/ tree. Write via
    # a temp file and os.replace so a planted symlink is replaced, not followed.
    write_file_atomic(dest, publishable_stats_config(kind))
    return dest


def stage_public_site(dest, kind="devnet"):
    """Copy the website into dest, with only a publishable stats config (never the real one).

    Only tracked files are copied from docs/ and stats/. The live (gitignored)
    stats/sumo_config.js is never a source. dest must not be, or be inside,
    the live stats/ or docs/ trees, including via a symlink. dest must also
    be an empty real folder (no existing files and no symlinks). Files are
    written via a temp file and os.replace.
    """
    refuse_live_publish_dest(dest, "public site")
    dest = os.path.abspath(dest)
    refuse_occupied_or_linked(dest)
    os.makedirs(dest, exist_ok=True)
    if os.path.islink(dest):
        raise SystemExit("refusing to write a public site into a symlink")
    for name in DOCS_PUBLISH:
        rel = os.path.join("docs", name)
        src = require_tracked(rel)
        if not os.path.isfile(src):
            raise SystemExit(f"missing docs/{name}; run this script without --publish-dir first")
        copy_file_atomic(src, os.path.join(dest, name))
    stats_dest = os.path.join(dest, "stats")
    if os.path.lexists(stats_dest):
        raise SystemExit("refusing to write a public site into a non-empty folder")
    os.makedirs(stats_dest, exist_ok=True)
    # Copy the Pages stats page from docs/stats/ (HOME links to ../index.html).
    # Never use the gitignored live stats/sumo_config.js as a source.
    for name in STATS_PUBLISH:
        if name == "sumo_config.js":
            raise SystemExit("internal error: real stats config must not be in the copy list")
        rel = os.path.join("docs", "stats", name)
        src = require_tracked(rel)
        if not os.path.isfile(src):
            raise SystemExit(f"missing docs/stats/{name}")
        copy_file_atomic(src, os.path.join(stats_dest, name))
    # Explicitly skip LIVE_STATS and the example filename (the published file is always sumo_config.js).
    write_publishable_stats_config(stats_dest, kind)
    published = open(os.path.join(stats_dest, "sumo_config.js"), encoding="utf-8").read()
    if not stats_config_is_publishable(published):
        os.remove(os.path.join(stats_dest, "sumo_config.js"))
        raise SystemExit("publish guard failed: staged stats config is not publishable")
    if os.path.isfile(LIVE_STATS):
        try:
            if os.path.samefile(os.path.join(stats_dest, "sumo_config.js"), LIVE_STATS):
                raise SystemExit("publish guard failed: staged config is the live file")
        except OSError:
            pass
        # Hidden browser miner (unlinked). Only tracked files under docs/mine/.
    mine_dest = os.path.join(dest, "mine")
    if os.path.lexists(mine_dest):
        raise SystemExit("refusing to write mine into a non-empty folder")
    os.makedirs(mine_dest, exist_ok=True)
    for name in MINE_PUBLISH:
        rel = os.path.join("docs", "mine", name)
        src = require_tracked(rel)
        if not os.path.isfile(src):
            raise SystemExit(f"missing docs/mine/{name}")
        copy_file_atomic(src, os.path.join(mine_dest, name))
    print("staged public site in", dest, f"(stats config: {kind})")
    return dest




APP_CSS = """
/* Sumo Frog shared app shell — Option B (light grey-white, white surfaces, strong blue accent). */
:root{
  --bg:#f5f7fb; --side:#ffffff; --card:#ffffff; --panel:#f1f4f9; --panel-line:#dde3ec;
  --line:#d9dfe8; --fg:#0b1220; --soft:#3d4654; --nav:#1f2937; --active:#e8eefc; --accent:#1d4ed8;
  --btn:#1d4ed8; --btn-hover:#1e40af; --btn-fg:#ffffff;
  --sm-bg:#e8eefc; --sm-fg:#1e40af; --sm-border:#c7d5f7;
  --danger-bg:#fef2f2; --danger-border:#b91c1c; --danger-fg:#7f1d1d;
  --warn-bg:#fffbeb; --warn-border:#b45309; --warn-fg:#78350f;
  --ok-bg:#eff6ff; --ok-border:#1d4ed8; --ok-fg:#1e3a8a;
}
*{box-sizing:border-box}
html,body{margin:0;height:100%}
body{font-family:Inter,system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--fg);-webkit-font-smoothing:antialiased;line-height:1.45}
a{color:inherit;text-decoration:none}
button{font:inherit;cursor:pointer}
button:focus-visible,a:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
img{image-rendering:pixelated;image-rendering:crisp-edges}
svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
svg.fill{fill:currentColor;stroke:none}
.skip{position:absolute;left:-9999px;top:8px;z-index:100;background:var(--accent);color:#fff;padding:8px 14px;border-radius:8px;font-weight:600}
.skip:focus{left:12px}

/* Shell: desktop left sidebar + main column */
.app{display:flex;min-height:100vh}
.side{width:232px;flex:none;display:flex;flex-direction:column;padding:18px 14px 16px;border-right:1px solid var(--line);background:var(--side)}
.brand{display:flex;align-items:center;gap:10px;font-weight:650;font-size:16px;letter-spacing:-.01em;padding:4px 10px 18px;color:var(--fg)}
.brand img{width:32px;height:32px;border-radius:50%}
.side nav .group{display:flex;flex-direction:column;gap:2px;padding:10px 0}
.side nav .group + .group{border-top:1px solid var(--line)}
.item{display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:10px;font-size:15px;font-weight:500;color:var(--nav);transition:background .12s}
.item:hover{background:var(--panel)}
.item.active{background:var(--active);color:var(--fg);font-weight:650;box-shadow:inset 3px 0 0 var(--accent)}
.notice{margin-top:auto;font-size:13px;line-height:1.45;color:var(--soft);padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--card)}
.notice strong{display:block;color:var(--fg);font-weight:650;margin-bottom:2px}
.notice strong::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;border:2px solid var(--accent);margin-right:6px;vertical-align:1px}
.side-credit{margin:10px 2px 0;font-size:11.5px;line-height:1.5;color:var(--soft);display:flex;flex-direction:column;gap:1px}
.credit-line{display:block;white-space:nowrap}

/* Top bar */
.main{flex:1;display:flex;flex-direction:column;min-width:0}
.top{height:60px;display:flex;align-items:center;justify-content:flex-end;padding:0 24px;border-bottom:1px solid var(--line);background:var(--bg)}
.mobile-brand{display:none}
.wallet-header-slot{margin-left:auto;display:inline-flex;align-items:center}

/* Wallet header button & account menu (wallet-connect.js) */
.wc-header{position:relative;display:inline-flex;align-items:center}
.wc-header-btn{height:36px;padding:0 16px;border-radius:999px;border:1px solid var(--sm-border);background:var(--sm-bg);color:var(--sm-fg);font-size:14px;font-weight:650;display:inline-flex;align-items:center;gap:8px;white-space:nowrap;transition:background .12s,border-color .12s}
.wc-header-btn:hover{background:#dce6fb;border-color:#a5bff4}
.wc-header-btn.is-connected{background:var(--card);color:var(--fg);border-color:var(--line);font-family:"JetBrains Mono",ui-monospace,monospace;font-size:13px;font-weight:600}
.wc-header-btn.is-connected::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--accent);flex:none}
.wc-menu{position:absolute;top:calc(100% + 8px);right:0;min-width:190px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:6px;box-shadow:0 12px 30px rgba(11,18,32,.12);z-index:50;display:flex;flex-direction:column;gap:2px}
.wc-menu[hidden]{display:none}
.wc-menu-item{text-align:left;background:transparent;border:0;color:var(--fg);font-size:14px;font-weight:550;padding:10px 12px;border-radius:8px;cursor:pointer}
.wc-menu-item:hover,.wc-menu-item:focus-visible{background:var(--panel)}

/* Wallet chooser modal (wallet-connect.js) */
.wc-backdrop{position:fixed;inset:0;background:rgba(11,18,32,.48);display:flex;align-items:center;justify-content:center;padding:16px;z-index:80}
.wc-backdrop[hidden]{display:none}
.wc-dialog{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px;box-shadow:0 20px 50px rgba(11,18,32,.2);color:var(--fg)}
.wc-dialog:focus{outline:none}
.wc-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}
.wc-title{margin:0;font-size:18px;font-weight:650;letter-spacing:-.015em;color:var(--fg)}
.wc-close{background:transparent;border:1px solid var(--line);color:var(--fg);border-radius:8px;padding:6px 12px;font-size:13.5px;font-weight:600}
.wc-close:hover{background:var(--panel)}
.wc-status{margin:0 0 12px;padding:10px 12px;border-radius:10px;border:1px solid var(--ok-border);border-left:4px solid var(--ok-border);background:var(--ok-bg);color:var(--ok-fg);font-size:13.5px;font-weight:550}
.wc-status[data-kind="error"]{border-color:var(--danger-border);background:var(--danger-bg);color:var(--danger-fg)}
.wc-status[data-kind="cancelled"]{border-color:var(--warn-border);background:var(--warn-bg);color:var(--warn-fg)}
.wc-list{display:flex;flex-direction:column;gap:8px}
.wc-section{margin:10px 0 2px;font-size:12px;font-weight:650;letter-spacing:.04em;text-transform:uppercase;color:var(--soft)}
.wc-row{display:flex;flex-direction:column;gap:4px}
.wc-row-main{display:flex;align-items:center;gap:12px;width:100%;padding:11px 14px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:var(--fg);text-decoration:none;text-align:left;transition:border-color .12s,background .12s}
.wc-row-main:hover:not(:disabled){border-color:var(--accent);background:var(--active)}
.wc-row-main:disabled{opacity:.55;cursor:not-allowed}
.wc-icon{width:32px;height:32px;border-radius:8px;flex:none;object-fit:contain;image-rendering:auto}
.wc-letter{display:inline-flex;align-items:center;justify-content:center;background:var(--active);border:1px solid var(--sm-border);color:var(--sm-fg);font-weight:700;font-size:15px}
.wc-name{font-weight:650;font-size:15px;flex:1;min-width:0;color:var(--fg)}
.wc-tags{display:inline-flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.wc-tag{font-size:11.5px;font-weight:650;padding:3px 8px;border-radius:999px;border:1px solid var(--sm-border);background:var(--card);color:var(--sm-fg)}
.wc-reason{margin:2px 0 4px 4px;font-size:12.5px;color:var(--danger-fg);font-weight:550}
.wc-help{margin:14px 0 0;font-size:12.5px;line-height:1.45;color:var(--soft)}

/* Mobile bottom nav & notice */
.bottom,.mobile-notice,.mobile-credit{display:none}
@media (max-width:760px){
  .side{display:none}
  .app{display:block}
  .main{min-height:100vh}
  .top{justify-content:space-between;padding:0 16px;height:58px;background:var(--side)}
  .mobile-brand{display:flex;padding:0}
  .mobile-brand img{width:30px;height:30px}
  .mobile-notice{display:block;margin:16px 0 0;width:100%;text-align:center;border:0;padding:0;background:transparent}
  .mobile-notice strong{display:inline-block;margin:0 4px 0 0}
  .mobile-credit{display:block;margin:6px 0 0;width:100%;text-align:center;font-size:11.5px;color:var(--soft)}
  .bottom{display:flex;position:fixed;left:0;right:0;bottom:0;height:68px;background:var(--side);border-top:1px solid var(--line);padding:6px 4px 8px;z-index:40}
  .bitem{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:11.5px;font-weight:550;color:var(--nav);border-radius:10px}
  .bitem svg{width:21px;height:21px}
  .bitem.active{color:var(--fg);font-weight:700}
  .bitem.active svg{stroke-width:2.3}
}

/* Shared content pages (Stats, Guide, Whitepaper) */
.page-wrap{width:100%;max-width:860px;margin:0 auto;padding:28px 28px 64px}
.page-head{margin-bottom:20px}
.page-head h1{margin:0;font-size:28px;font-weight:700;letter-spacing:-.025em;color:var(--fg);line-height:1.2}
.page-sub{margin:8px 0 0;font-size:15px;color:var(--soft);line-height:1.5}
.page-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:14px}
.dl-btn{display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px;border-radius:10px;background:var(--btn);color:var(--btn-fg);font-size:14px;font-weight:650;transition:background .12s}
.dl-btn:hover{background:var(--btn-hover)}
.dl-btn.secondary{background:var(--card);color:var(--fg);border:1px solid var(--line)}
.dl-btn.secondary:hover{background:var(--panel)}
.desktop-guide{margin-top:16px}
.desktop-guide summary{cursor:pointer;font-size:17px;font-weight:650;color:var(--fg)}
.desktop-guide-body{margin-top:20px;padding-top:18px;border-top:1px solid var(--line)}
.side-credit a,.mobile-credit a{color:inherit;text-decoration:underline;text-underline-offset:2px}
.side-credit a:hover,.mobile-credit a:hover{color:var(--accent)}
.net-pill{display:inline-flex;align-items:center;gap:6px;margin-top:12px;padding:5px 11px;border-radius:999px;background:var(--active);border:1px solid var(--sm-border);color:var(--sm-fg);font-size:12.5px;font-weight:600}
.net-pill::before{content:"";width:7px;height:7px;border-radius:50%;border:2px solid var(--accent)}

/* Document / prose card */
.doc-card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:28px 32px}
.prose{font-size:15.5px;line-height:1.68;color:var(--fg)}
.prose > :first-child{margin-top:0}
.prose > :last-child{margin-bottom:0}
.prose h1{font-size:26px;font-weight:700;letter-spacing:-.02em;margin:0 0 12px;line-height:1.25}
.prose h2{font-size:19px;font-weight:650;letter-spacing:-.015em;margin:28px 0 10px;padding-top:18px;border-top:1px solid var(--line);color:var(--fg)}
.prose h2:first-child{margin-top:0;padding-top:0;border-top:0}
.prose h3{font-size:16px;font-weight:650;margin:20px 0 8px;color:var(--fg)}
.prose p{margin:0 0 14px;color:var(--fg)}
.prose ul,.prose ol{margin:0 0 16px;padding-left:22px}
.prose li{margin:0 0 6px}
.prose a{color:var(--accent);text-decoration:underline;text-underline-offset:2px;font-weight:550}
.prose a:hover{color:var(--btn-hover)}
.prose a.dl-btn{color:var(--btn-fg);text-decoration:none}
.prose a.dl-btn:hover{color:var(--btn-fg);background:var(--btn-hover)}
.prose strong{font-weight:650;color:var(--fg)}
.prose blockquote{margin:16px 0;padding:12px 16px;background:var(--panel);border:1px solid var(--panel-line);border-left:4px solid var(--accent);border-radius:10px;color:var(--soft)}
.prose blockquote p:last-child{margin-bottom:0}
.prose code{font:500 13.5px/1.45 "JetBrains Mono",ui-monospace,monospace;background:var(--panel);border:1px solid var(--panel-line);padding:1px 6px;border-radius:6px;color:var(--fg);word-break:break-word}
.prose pre{margin:14px 0 16px;padding:14px 16px;background:var(--panel);border:1px solid var(--panel-line);border-radius:12px;overflow-x:auto}
.prose pre code{background:none;border:0;padding:0;font-size:13px}
.prose img{display:block;max-width:100%;height:auto;margin:16px 0;border-radius:12px;border:1px solid var(--line);image-rendering:auto}
.prose hr{border:0;border-top:1px solid var(--line);margin:24px 0}

/* Tables (Guide, Whitepaper, Stats) */
.tablewrap{overflow-x:auto;margin:14px 0 18px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
.tablewrap table{width:100%;border-collapse:collapse;font-size:14px;text-align:left}
.tablewrap th,.tablewrap td{padding:10px 14px;border-bottom:1px solid var(--line);vertical-align:top}
.tablewrap tr:last-child td,.tablewrap tr:last-child th{border-bottom:0}
.tablewrap th{background:var(--panel);font-size:12px;font-weight:650;letter-spacing:.03em;text-transform:uppercase;color:var(--soft)}
.tablewrap td code{font:500 13px/1.4 "JetBrains Mono",ui-monospace,monospace;background:var(--panel);border:1px solid var(--panel-line);padding:2px 6px;border-radius:6px}
.tablewrap td a{color:var(--accent);text-decoration:underline;text-underline-offset:2px}

/* Stats page */
.err-box{margin:0 0 16px;padding:12px 14px;border-radius:12px;background:var(--danger-bg);border:1px solid var(--danger-border);border-left:4px solid var(--danger-border);color:var(--danger-fg);font-size:14px;font-weight:550}
.err-box:empty{display:none}
.stats-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:0 0 22px}
.stats-grid .card{width:auto;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:650;letter-spacing:.03em;color:var(--soft)}
.stats-grid .card b{font-size:21px;font-weight:700;letter-spacing:-.02em;color:var(--fg);font-variant-numeric:tabular-nums;line-height:1.2}
.stats-grid .card.hi{background:var(--active);border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}
.stats-grid .card.hi b{color:var(--sm-fg)}
.section-card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px;margin-bottom:16px}
.section-card h2{margin:0 0 12px;font-size:17px;font-weight:650;letter-spacing:-.01em;color:var(--fg)}
.section-card .tablewrap{margin:0}
.topmsg{margin:0;padding:12px 14px;border-radius:10px;background:var(--warn-bg);border:1px solid var(--warn-border);border-left:4px solid var(--warn-border);color:var(--warn-fg);font-size:13.5px;line-height:1.45}
.topmsg:empty{display:none}
.stats-foot{margin:18px 2px 0;font-size:13px;color:var(--soft);line-height:1.5}
.stats-foot a{color:var(--accent);text-decoration:underline;font-family:"JetBrains Mono",ui-monospace,monospace}

@media (max-width:960px){
  .stats-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (max-width:760px){
  .page-wrap{padding:18px 14px 96px}
  .page-head h1{font-size:24px}
  .doc-card{padding:18px 16px;border-radius:14px}
  .section-card{padding:14px 14px;border-radius:14px}
  .stats-grid .card b{font-size:18px}
}

/* Roadmap */
.road-h{margin:0 0 12px;font-size:17px;font-weight:650;color:var(--fg)}
.roadmap{list-style:none;padding:0;margin:0 0 22px 8px;border-left:2px solid var(--line)}
.rm{display:flex;gap:14px;align-items:baseline;padding:0 0 16px 22px;position:relative;color:var(--fg);font-size:15px;line-height:1.45}
.rm::before{content:"";position:absolute;left:-8px;top:6px;width:14px;height:14px;border-radius:50%;background:var(--card);border:3px solid var(--soft)}
.rm.done::before{background:var(--fg);border-color:var(--fg)}
.rm .status{flex:0 0 78px;font:700 12px/1 "JetBrains Mono",ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;padding:6px 0;text-align:center;border-radius:4px;border:1px solid var(--fg);color:var(--fg)}
.rm.done .status{background:var(--fg);color:#ffffff;border-color:var(--fg)}
.fine{color:var(--soft);font-size:14px;line-height:1.5;margin:8px 0 0}

/* Recent blocks and your blocks */
.feed{width:460px;max-width:100%;margin-top:14px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px 16px 12px;text-align:left}
.feed[hidden]{display:none}
.feed-title{margin:0 0 8px;font-size:16px;font-weight:650;color:var(--fg)}
.feed-status,.feed-summary,.feed-note{margin:0;font-size:13px;line-height:1.45;color:var(--soft)}
.feed-summary{color:var(--fg);font-weight:600;margin-bottom:6px}
.feed-note{margin-top:8px}
.feed-list{list-style:none;margin:8px 0 0;padding:0}
.feed-list li{display:grid;grid-template-columns:auto 1fr auto;gap:4px 10px;padding:8px 0;border-top:1px solid var(--line);font-size:13.5px;color:var(--fg)}
.feed-list .fb{font-weight:650;font-variant-numeric:tabular-nums}
.feed-list a{color:var(--accent);text-decoration:underline;text-underline-offset:2px;font-family:"JetBrains Mono",ui-monospace,monospace}
.feed-list .fr{font-variant-numeric:tabular-nums;font-weight:600;text-align:right}
.feed-list .ft{grid-column:2 / 4;color:var(--soft);font-size:12.5px}
.first-win{text-align:left;border:1px solid var(--line);border-left:4px solid var(--fg);border-radius:10px;padding:8px 10px;background:var(--panel);color:var(--fg)}
.first-win[hidden],.approval-result[hidden]{display:none}
.approval-result{margin:10px 0 0;padding:10px 12px;border-radius:10px;border:1px solid var(--warn-border);border-left:4px solid var(--warn-border);background:var(--warn-bg);color:var(--warn-fg);font-size:13.5px;line-height:1.45;font-weight:550}
#status-badge{max-width:240px;white-space:normal}
"""


def write_app_css():
    """Write the shared Option B app shell stylesheet to docs/app.css."""
    fonts = font_face("Inter", "Inter-latin.woff2", "400 700") + "\n" + font_face("JetBrains Mono", "JetBrainsMono-latin.woff2", "400 700")
    out = os.path.join(ROOT, "docs", "app.css")
    write_file_atomic(out, fonts + "\n" + APP_CSS.lstrip())
    print("wrote docs/app.css")

SVG_MINE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 4.5a4 4 0 0 0-5 5L4 15v5h5l5.5-5.5a4 4 0 0 0 5-5l-2.6 2.6-2.5-.5-.5-2.5z"/></svg>'
SVG_STATS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>'
SVG_GUIDE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5"/><path d="M8 7.5h8M8 11h6"/></svg>'
SVG_PAPER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>'
SVG_ROAD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/></svg>'
SVG_GH = '<svg viewBox="0 0 24 24" aria-hidden="true" class="fill"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56v-2.1c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.18-3.1-.12-.29-.51-1.46.11-3.05 0 0 .96-.31 3.15 1.18a10.9 10.9 0 0 1 5.74 0c2.19-1.49 3.15-1.18 3.15-1.18.62 1.59.23 2.76.11 3.05.74.81 1.18 1.84 1.18 3.1 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z"/></svg>'


def app_shell(title, current, main_html, *, prefix="", stats_href="stats/", extra_head="", extra_body="", extra_scripts="", include_wallet_page=True):
    """Render any Sumo Frog page inside the shared Option B app shell."""
    def nav_item(cls, key, href, svg, label, external=False):
        active = " active" if current == key else ""
        cur = ' aria-current="page"' if current == key else ""
        ext = ' target="_blank" rel="noopener noreferrer"' if external else ""
        return f'<a class="{cls}{active}" href="{href}"{cur}{ext}>{svg}<span>{label}</span></a>'

    mine_href = f"{prefix}index.html"
    guide_href = f"{prefix}mining-guide.html"
    wp_href = f"{prefix}whitepaper.html"
    road_href = f"{prefix}roadmap.html"

    side_g1 = (
        nav_item("item", "mine", mine_href, SVG_MINE, "Mine")
        + nav_item("item", "stats", stats_href, SVG_STATS, "Stats")
    )
    side_g2 = (
        nav_item("item", "guide", guide_href, SVG_GUIDE, "Guide")
        + nav_item("item", "whitepaper", wp_href, SVG_PAPER, "Whitepaper")
        + nav_item("item", "roadmap", road_href, SVG_ROAD, "Roadmap")
        + nav_item("item", "github", GITHUB, SVG_GH, "GitHub", external=True)
    )
    bottom = (
        nav_item("bitem", "mine", mine_href, SVG_MINE, "Mine")
        + nav_item("bitem", "stats", stats_href, SVG_STATS, "Stats")
        + nav_item("bitem", "guide", guide_href, SVG_GUIDE, "Guide")
        + nav_item("bitem", "whitepaper", wp_href, SVG_PAPER, "Whitepaper")
        + nav_item("bitem", "roadmap", road_href, SVG_ROAD, "Roadmap")
        + nav_item("bitem", "github", GITHUB, SVG_GH, "GitHub", external=True)
    )
    wallet_scripts = ""
    if include_wallet_page:
        config_src = "sumo_config.js" if current == "stats" else f"{prefix}stats/sumo_config.js"
        wallet_scripts = (
            f'<script src="{config_src}"></script>\n'
            f'<script src="{prefix}mine/solana.js"></script>\n'
            f'<script src="{prefix}mine/wallet-connect.js"></script>\n'
            f'<script src="{prefix}wallet-page.js"></script>\n'
        )
    author = f'<a href="{X_URL}" target="_blank" rel="noopener noreferrer">lebongo420</a>'
    main_html = main_html.replace('<p class="mobile-credit">Author: lebongo420', '<p class="mobile-credit">Author: ' + author)
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<link rel="icon" type="image/png" sizes="32x32" href="{prefix}favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="{prefix}favicon-16.png">
<link rel="apple-touch-icon" href="{prefix}apple-touch-icon.png">
<link rel="stylesheet" href="{prefix}app.css">
{extra_head}</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="app">
  <aside class="side">
    <a class="brand" href="{mine_href}"><img src="{prefix}sumo_logo.png" alt="$SUMO logo" width="32" height="32"><span>Sumo Frog</span></a>
    <nav aria-label="Main">
      <div class="group">{side_g1}</div>
      <div class="group">{side_g2}</div>
    </nav>
    <p class="notice" role="note"><strong>Devnet</strong><span>Test $SUMO has no monetary value.</span></p>
    <p class="side-credit"><span class="credit-line">Author: {author}</span><span class="credit-line">Coin logo by Pixy</span></p>
  </aside>

  <div class="main">
    <header class="top">
      <a class="brand mobile-brand" href="{mine_href}"><img src="{prefix}sumo_logo.png" alt="$SUMO logo" width="30" height="30"><span>Sumo Frog</span></a>
      <span id="wallet-header-slot" class="wallet-header-slot"></span>
    </header>

    {main_html}

    <nav class="bottom" aria-label="Main">{bottom}</nav>
  </div>
</div>
{extra_body}{wallet_scripts}{extra_scripts}</body>
</html>
"""




def roadmap_page():
    """Short Done / Planned roadmap, in the same app shell as the other pages."""
    done = [
        "Program live on Solana devnet, with automated tests",
        "Browser miner on the front page",
        "Connect wallet, so you can mine with your own wallet",
        "Phantom, Solflare and Backpack all working on devnet",
        "Windows desktop miner (v0.6.4) with payout address and withdraw",
        "Whitepaper, mining guide and a public devnet stats page",
        "Yearly halving schedule: 20 SUMO per block, halving every 525,600 blocks",
    ]
    planned = [
        "More testing and fixes on devnet",
        "Mainnet launch, when ready",
        "Optional tip jar",
    ]
    def items(kind, label, rows):
        return "".join(
            f'<li class="rm {kind}"><span class="status">{label}</span><span>{text}</span></li>'
            for text in rows
        )
    main_html = (
        '<main class="page-wrap" id="main">'
        '<div class="page-head"><h1>Roadmap</h1>'
        '<p class="page-sub">Where $SUMO is now, and what may come later.</p></div>'
        '<div class="doc-card">'
        '<h2 class="road-h">Done</h2>'
        '<ul class="roadmap">' + items("done", "Done", done) + '</ul>'
        '<h2 class="road-h">Planned</h2>'
        '<ul class="roadmap">' + items("planned", "Planned", planned) + '</ul>'
        '<p class="fine">No dates are set. Planned items may change. '
        'This roadmap makes no claim about price, value or returns, and it does not promise a sale or a listing.</p>'
        '</div>'
        '<p class="notice mobile-notice" role="note"><strong>Devnet</strong> Test $SUMO has no monetary value.</p>'
        '<p class="mobile-credit">Author: lebongo420 · Coin logo by Pixy</p>'
        '</main>'
    )
    html = app_shell("Roadmap · Sumo Frog ($SUMO)", "roadmap", main_html)
    open(os.path.join(ROOT, "docs", "roadmap.html"), "w", encoding="utf-8").write(html)
    print("wrote docs/roadmap.html")


def mine_page():

    """Rebuild docs/mine/index.html (hidden browser miner). JS assets live in docs/mine/."""
    gen = os.path.join(ROOT, "scripts", "gen_mine_page.py")
    if not os.path.isfile(gen):
        print("mine page: scripts/gen_mine_page.py missing; left docs/mine/ as-is")
        return
    import subprocess
    subprocess.check_call([sys.executable, gen], cwd=ROOT)
    print("wrote docs/mine/index.html")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Build the Sumo Frog website, or stage a public copy")
    ap.add_argument("--publish-dir", help="copy the built site here with only the example or devnet stats config")
    ap.add_argument("--stats-network", choices=("example", "devnet"), default="devnet",
                    help="which stats config to put in --publish-dir (default: public devnet)")
    args = ap.parse_args(argv)
    if args.publish_dir:
        return stage_public_site(args.publish_dir, args.stats_network)
    images()
    home_page()
    whitepaper_page()
    guide_page()
    roadmap_page()
    stats_page()
    write_app_css()


if __name__ == "__main__":
    main()
