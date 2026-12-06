# Xift

A Chrome extension that hides attention-grabbing slop on your X home feed and reply threads. A compact static embedding table runs in plain JavaScript inside your browser, so there is no AI service, no WebAssembly runtime, and no running cost. Nothing leaves your browser.

**[Try the live visual playground -> https://anri-lombard.github.io/Xift/](https://anri-lombard.github.io/Xift/)**

[![Xift live visual playground showing sifted feed posts, an amber score gauge, and diverging factor bars](docs/playground-preview.png)](https://anri-lombard.github.io/Xift/)

## Install

1. Open `chrome://extensions` and turn on Developer mode.
2. Click **Load unpacked** and choose this folder.
3. Open or reload `x.com/home`.

You can test the full v0.4 scoring engine without installing the extension at [anri-lombard.github.io/Xift](https://anri-lombard.github.io/Xift/), or locally by serving `docs/index.html` over HTTP. Writing signals and hashed n-grams score at 0 ms, and serving over HTTP or GitHub Pages also loads the bundled 7.3 MB `potion-base-8M` table for live extension parity and taste rules.

## What it looks at

Each post gets a score from a decoupled logistic regression over these inputs:

| Input | What it adds | Starts at |
|---|---|---|
| Static embedding | Meaning from `minishlab/potion-base-8M` (256d per-row int8, MIT) running in plain JavaScript, seeded from 72 posts in `tools/seeds.source.json` | Fitted to the seeds |
| Hashed n-grams | 2,048 signed word 1-2 gram and character 4-gram buckets (`Ng2k`) over the post, quote, link card title, and image alt text | Fitted to the seeds |
| Writing patterns | 15 rules covering engagement bait, money pitches, alarm headlines, hype, outrage, slop cliches, listicle and thread hooks, hashtags, all caps, broetry, short-line cadence, and heavy emoji | Hand-set weight |
| Writing in its favour | Long plain outer text, and a high ratio of bookmarks to likes | Small negative weight |
| Author and link domain | What you have taught it about this handle (`a:<handle>`) and shared link domain (`d:<domain>`) | 0 |
| Taste rules | Optional Day-0 Hide/Keep plain-English phrases (seed-centered cosine margin) plus exact `@handle` and `domain:` overrides | User-defined |
| Your clicks | **Slop** = 1, **Not slop** = 2, bookmark = 1, like = 0.4, native X **Not interested** = 0.75; **Mute @handle** hides an account directly | |

Ads are always hidden. Structural rules like all caps, broetry, short-line cadence, emoji, hashtags, and long plain text inspect only the outer post text, while rhetoric rules and text vectors also inspect quoted posts, link card titles, and image alt text.

Xift deliberately ignores verified badges, view counts, reply ratios, and whether a post is mostly media. These cover whole groups of posts and say little about quality.

Each click refits the model over up to 1,500 stored examples with decoupled L2 ridges: `0.45` for embeddings, `0.60` for n-grams, `0.40` for authors and domains, and `3.0` for writing signals. Explicit verdicts persist across page reloads via a non-reversible 32-bit post hash, and marking the same post twice replaces the first verdict. Because people click Slop far more often than Not slop, the running average of posts scrolled past acts as a weak keep anchor sized to the click imbalance.

## How well it works

All numbers below come directly from running the shipped v0.4 JavaScript (`src/embed.js`, `src/signals.js`, `src/seeds.js`, `src/model.js`) in Node.js across six deterministic click orders.

### Footprint and speed (v0.3 ONNX MiniLM vs v0.4 Pure-JS Potion-8M)

| Metric | v0.3 (`all-MiniLM-L6-v2` ONNX) | v0.4 (`potion-base-8M` + `Ng2k`) |
|---|---|---|
| Package size (zipped / unpacked) | 19.28 MiB / 36.46 MiB | 6.63 MiB / 7.68 MiB |
| Active RAM (idle RAM) | ~280 MB (0 MB after 5 min) | ~15 MB (0 MB after 30 s) |
| Embed latency per post | ~10 ms (WASM) | 0.024 ms (Node V8) |
| Refit latency (`fit()` at 100 clicks) | ~12 ms | 16.1 ms |
| Permissions and CSP | `storage`, `offscreen`, `wasm-unsafe-eval` | `storage` only, `script-src 'self'` |

### Held-out clickbait headlines (2,000 held-out)

Each cell shows slop caught, then good posts hidden, at the Normal `0.5` setting. Headlines are cleaner than a real feed, so this tracks ranking stability rather than live feed accuracy. At 100 slop clicks, calibrated recall at 1% false positives reaches `68.1%`, up from `60.8%` in v0.3, while Normal-threshold false positives drop in half from `1.6%` to `0.8%`.

| Clicks | Only Slop clicks | 80% Slop clicks | 50% Slop clicks |
|---|---|---|---|
| 0 | 19.5%, 0.2% | 19.5%, 0.2% | 19.5%, 0.2% |
| 10 | 22.4%, 0.1% | 22.0%, 0.1% | 25.6%, 0.3% |
| 25 | 31.7%, 0.2% | 30.9%, 0.2% | 37.0%, 0.3% |
| 50 | 45.4%, 0.4% | 43.2%, 0.3% | 50.7%, 0.5% |
| 100 | 63.0%, 0.8% | 59.4%, 0.5% | 66.2%, 0.8% |

### Held-out multi-modal X feed (72 authors, 68.7% no-regex slop)

Splits disjoint unseen authors from seen authors, with same-topic non-slop posts across ML research, economics, policy, and casual notes to test collateral false positives. Each cell shows caught and good hidden at the Normal `0.5` setting, followed by calibrated recall at 1% false positives as `R@1%`.

| Clicks | Unseen authors (100% Slop) | Unseen authors (50% Slop) | Seen authors (100% Slop) |
|---|---|---|---|
| 0 | 64.9%, 0.5% (R@1%: 67.9%) | 64.9%, 0.5% (R@1%: 67.9%) | 61.0%, 1.0% (R@1%: 54.9%) |
| 10 | 57.5%, 0.2% (R@1%: 74.2%) | 67.1%, 0.6% (R@1%: 71.8%) | 60.8%, 0.7% (R@1%: 72.1%) |
| 25 | 58.2%, 0.0% (R@1%: 76.7%) | 68.2%, 0.6% (R@1%: 73.0%) | 67.2%, 0.3% (R@1%: 79.9%) |
| 50 | 61.0%, 0.0% (R@1%: 78.9%) | 69.4%, 0.2% (R@1%: 75.9%) | 78.0%, 0.2% (R@1%: 89.5%) |
| 100 | 64.6%, 0.0% (R@1%: 80.8%) | 70.9%, 0.6% (R@1%: 77.3%) | 89.1%, 0.1% (R@1%: 94.9%) |

## Limits

- Xift can only hide posts on screen. It cannot make X serve better ones, and X does not see what you hide.
- Short, context-starved text stays hard for any lightweight local model. On five-word unseen titles without metadata, text-only recall at 1% false positives still sits in the low teens. Separating bot spam from real users inside one single topic relies heavily on account, link domain, and quote context or explicit taste rules.
- It reads visible text, quotes, link cards, and image alt text, so unlabelled screenshots, memes, and videos remain invisible.
- Calm, grammatical misinformation and undisclosed sponsorships look like plain text.
- Writing patterns target English, though all-caps detection ignores caseless scripts like Japanese, Chinese, Arabic, Hebrew, and Hindi.
- X ships no stable DOM contract, so `src/parse.js` supports both XDS and legacy `data-testid` markup. A major frontend redesign can still break parsing.
- Training lives in `chrome.storage.local` on one browser profile. Use **Export** and **Import** in the popup to move `.xift.json` weights and taste rules between profiles.

## Rebuilding seeds and running tests

Edit `tools/seeds.source.json`, then rebuild `src/seeds.js` with standard Python 3 and no third-party packages:

```sh
python3 tools/build_seeds.py
```

Run the zero-dependency Node verification suite covering embedder parity, parser fixtures, signals, taste rules, migrations, export/import, and `docs/index.html` parity:

```sh
node tools/test/unit.mjs
```

## Publishing

`./package.sh` builds `dist/xift-0.4.0.zip` for the Chrome Web Store with only runtime assets. Listing text and permission answers are in [store/LISTING.md](store/LISTING.md), and the images are in `store/`. See [PRIVACY.md](PRIVACY.md) for the privacy policy. Xift is [MIT licensed](LICENSE), and model provenance is in [docs/model/SOURCE.txt](docs/model/SOURCE.txt).

---

More local-first ML tools by [@Anri-Lombard](https://github.com/Anri-Lombard): [tokentax](https://github.com/Anri-Lombard/tokentax) · [sleeptrain](https://github.com/Anri-Lombard/sleeptrain) · [sallm](https://github.com/Anri-Lombard/sallm) · [AntigravityLimits](https://github.com/Anri-Lombard/AntigravityLimits)
