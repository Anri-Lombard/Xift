# Chrome Web Store listing

## Name

Xift

## Summary

Hides attention-grabbing slop on your X home feed and replies. No AI service, no cost, and it learns from your clicks.

## Category

Workflow & Planning, or Tools if that fits better at submission.

## Description

Xift hides engagement bait, hype, money pitches, outrage and ads from your X home feed (and optionally reply threads), so the posts left are easier to read.

It uses no AI service and no WebAssembly runtime. A compact static embedding model (potion-base-8M, int8 quantized) runs directly in plain JavaScript alongside hashed n-grams and plain writing rules that catch keyword-comment bait, alarm headlines, cliches and listicle hooks.

It adapts from Day 0 and learns from your clicks:

- Add optional Taste rules in the popup: plain-English phrases ("crypto giveaways", "PyTorch systems"), `@handles`, or `domain:site.com`.
- Hover over a post and click Slop. The post crumbles away, and Xift shows you fewer like it (with an optional one-click Mute @handle on the note).
- Click Not slop on anything hidden by mistake.
- Bookmarking a post counts as a keep, liking counts as a weaker keep, and X's own Not interested / Mute menu items teach Xift too.
- Export or import your trained `.xift.json` profile anytime.

Hidden posts leave a one-line note with the reason, so you can always check its work. You can also remove them completely.

Your data stays yours. Xift has no servers, accounts or analytics, and nothing leaves your browser.

Limits: Xift can only hide posts, so it can't make X show you better ones. It reads text, quoted posts, link cards and image alt text, not what's inside unlabelled images or videos, and it works best in English. The download is about 7 MB and uses roughly 17 MB of memory while active, released automatically after 30 idle seconds.

Xift is an independent project and isn't affiliated with or endorsed by X Corp.

## Single purpose

Hides low-quality posts on the X home feed and optional reply threads, using local rules, a bundled static embedding model and online learning trained by the user's clicks.

## Permission justification

- **storage:** saves the user's settings, daily counts, taste rules, muted handles and locally trained model.
- **Content script on x.com:** reads posts on the home feed (and optional reply threads) locally to score and hide slop.

## Remote code

No. All code and the quantized static embedding table ship in the package. The content security policy limits the extension's pages to `script-src 'self'; object-src 'self'; connect-src 'self'`.

## Data usage

The extension reads website content on x.com locally to do its single purpose. No data is collected by the developer or sent off the device, so no data categories are declared as collected.

## Privacy policy

The store needs a public URL. Host `PRIVACY.md` somewhere public, such as a GitHub repository, and paste the link.

## Images

| Slot | File |
|---|---|
| Icon, 128x128 (in the package) | `icons/icon-128.png` |
| Screenshot, 1280x800 | `store/screenshot-1280x800.png` |
| Small promo tile, 440x280 | `store/promo-440x280.png` |
