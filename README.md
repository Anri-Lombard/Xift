# Xift

A Chrome extension that hides attention-grabbing slop on your X home feed. A small language model runs inside your browser, so there is no AI service and no running cost, and nothing leaves your browser.

![Xift hiding posts on an example feed, with its popup open](store/screenshot-1280x800.png)

## Install

1. Open `chrome://extensions` and turn on Developer mode.
2. Click **Load unpacked** and choose this folder.
3. Open or reload `x.com/home`.

To try the writing-pattern rules and starting weights without installing the 37 MB extension, open [docs/index.html](docs/index.html) in any browser (or serve `docs/` with GitHub Pages). It scores text patterns locally while the Chrome extension adds the local MiniLM embeddings and click-trained weights.

## What it looks at

Each post gets a score from a logistic regression over these inputs:

| Input | What it adds | Starts at |
|---|---|---|
| Embedding | The post's meaning, from all-MiniLM-L6-v2 running locally. Starts from 72 example posts in `tools/seeds.source.json` | Fitted to the examples |
| Writing patterns | Engagement requests, money pitches, alarm headlines, hype phrasing, outrage, listicle and thread hooks, hashtag stuffing, all caps, one-line-per-sentence style, heavy emoji | Hand-set weight |
| Writing in its favour | Long plain text, and a high share of bookmarks to likes | Small negative weight |
| Author | What you've taught it about this account | 0 |
| Your clicks | **Slop** and **Not slop** count fully, a bookmark counts as a full keep, a like as 0.4 of one | |

Ads are always hidden.

It deliberately ignores verified badges, view counts, reply ratios, and whether a post is mostly media. These say little about quality, and they cover whole groups of posts. An earlier version used them: five Slop clicks on verified accounts moved that one weight far enough to hide every verified account, and a short caption on a video counted against it.

A click refits the model over everything you've taught it. Weights are pulled back towards where they started, more strongly for writing patterns than for authors or the embedding, so a few clicks can't reverse a whole category. Marking the same post twice replaces the first verdict.

People click Slop far more often than Not slop, and a model fed only Slop learns that everything is slop. So the average post you've scrolled past counts as a weak keep, sized to how far your clicks lean towards Slop.

## How well it works

Measured on 1,000 held-out news headlines, using the shipped code with embeddings from the bundled model, averaged over six click orders. Each cell shows slop caught, then good posts hidden, at the Normal setting. Headlines are an easier task than a real feed, so this ranks methods and doesn't predict accuracy on your feed.

| Clicks | Only Slop clicks | 80% Slop clicks | 50% Slop clicks |
|---|---|---|---|
| 0 | 21%, 0.4% | 21%, 0.4% | 21%, 0.4% |
| 10 | 37%, 0.6% | 36%, 0.6% | 33%, 0.7% |
| 25 | 54%, 0.5% | 53%, 0.8% | 50%, 1.0% |
| 50 | 70%, 0.8% | 68%, 1.0% | 66%, 1.3% |
| 100 | 79%, 1.1% | 78%, 1.2% | 81%, 2.1% |

## Limits

- It can only hide posts. It can't make X serve better ones, and X doesn't see what you hide.
- It reads text, so it can't judge what an image or video shows.
- The writing patterns are English only, and the model is at its best in English.
- The install is about 37 MB unpacked. The offscreen page holds a few hundred MB while you scroll and closes after five idle minutes.
- X has no stable test ids, so the parser relies on permalinks, `aria-label`s and `dir="auto"`. A redesign can break it.
- Everything is stored in `chrome.storage.local`, so your training stays on one browser profile.

## Rebuilding the starting examples

Edit `tools/seeds.source.json`, then run `python3 tools/build_seeds.py` from this folder. It needs `onnxruntime`, `tokenizers` and `numpy`.

## Publishing

`./package.sh` builds the zip for the Chrome Web Store. Listing text and permission answers are in [store/LISTING.md](store/LISTING.md), and the images are in `store/`. See [PRIVACY.md](PRIVACY.md) for the privacy policy. Xift is [MIT licensed](LICENSE); licences for the bundled runtime and model are in `vendor/ort/SOURCE.txt` and `model/SOURCE.txt`.

---

More local-first ML tools by [@Anri-Lombard](https://github.com/Anri-Lombard): [tokentax](https://github.com/Anri-Lombard/tokentax) · [sleeptrain](https://github.com/Anri-Lombard/sleeptrain) · [sallm](https://github.com/Anri-Lombard/sallm) · [AntigravityLimits](https://github.com/Anri-Lombard/AntigravityLimits)
