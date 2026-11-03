# Chrome Web Store listing

## Name

Xift

## Summary

Hides attention-grabbing slop on your X home feed. No AI service, no cost, and it learns from your clicks.

## Category

Workflow & Planning, or Tools if that fits better at submission.

## Description

Xift hides engagement bait, hype, money pitches, outrage and ads from your X home feed, so the posts left are easier to read.

It uses no AI service. A small language model ships inside the extension and runs in your browser, alongside plain rules that catch things like requests to comment a keyword, alarm headlines and listicle hooks.

Then it learns what you count as slop:

- Hover over a post and click Slop. The post crumbles away, and Xift shows you fewer like it.
- Click Not slop on anything hidden by mistake.
- Bookmarking a post counts as a keep, and liking one counts as a weaker keep.

Hidden posts leave a one-line note with the reason, so you can always check its work. You can also remove them completely.

Your data stays yours. Xift has no servers, accounts or analytics, and nothing leaves your browser.

Limits: Xift can only hide posts, so it can't make X show you better ones. It reads text, not what's in images or videos, and it works best in English. The download is about 20 MB, and it uses a few hundred MB of memory while you scroll, released after five idle minutes.

Xift is an independent project and isn't affiliated with or endorsed by X Corp.

## Single purpose

Hides low-quality posts on the X home feed, using local rules and a local model trained by the user's clicks.

## Permission justification

- **storage:** saves the user's settings, daily counts and locally trained model.
- **offscreen:** runs the bundled language model in an offscreen page, since a service worker can't hold it in memory and it shouldn't slow down the x.com tab. The page closes itself after five idle minutes.
- **Content script on x.com:** reads the posts on the home feed to score them, and hides the ones the user wouldn't want.
- **wasm-unsafe-eval in the extension's content security policy:** the bundled ONNX Runtime runs the model as WebAssembly. The WASM file ships in the package.

## Remote code

No. All code, the WebAssembly runtime and the model ship in the package. The content security policy limits the extension's pages to `connect-src 'self'`.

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
