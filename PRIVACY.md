# Xift privacy policy

Xift collects nothing. It has no servers, no accounts and no analytics, and it makes no network requests of its own. The static embedding table ships inside the extension, and the extension's content security policy blocks its own pages from connecting anywhere else (`connect-src 'self'`).

## What it reads

On your X home feed (`x.com/home`), and on reply threads (`x.com/*/status/*`) if you turn on replies in the popup, Xift inspects each post on screen to decide whether to hide it. It reads the visible text, quoted post text, link card domain and title, image alt text, author handle, like and bookmark counts, and whether the post is an ad. It also notices when you click like, bookmark, or X's own Not interested and Mute menu items on a post. All of this stays inside your browser and is never sent anywhere.

## What it stores

These are kept only in your browser's extension storage (`chrome.storage.local`), on your device:

- your settings and any taste rules or muted handles you add
- today's counts of posts checked and hidden
- the training model: up to 1,500 examples from posts you marked, liked or bookmarked, plus the weights fitted to them

Each stored example holds a non-reversible 32-bit hash of the post id, the author handle, link domain, matched writing signal names, and your label. It also holds a compact 256-number semantic embedding and a sparse hashed n-gram vector. The model keeps running totals of the embeddings and n-gram vectors of posts you scroll past so it knows what your feed looks like on average. Xift never stores post text, and exported `.xift.json` backups contain only these model numbers, rules, and settings.

## How to delete it

Click **Forget training** in the popup to clear the stored model, or remove the extension from Chrome to delete everything it saved on your device.

## Changes

If a future version changes any of what Xift reads or stores locally, this privacy policy will be updated in the same release.
