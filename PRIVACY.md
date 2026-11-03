# Xift privacy policy

Xift collects nothing. It has no servers, no accounts and no analytics, and it makes no network requests of its own. The language model and its runtime ship inside the extension, and the extension's security policy blocks its own pages from connecting to anything else.

## What it reads

On your X home feed (`x.com/home`), Xift reads the text, author handle, like count and bookmark count of each post on screen, and whether it is marked as an ad, so it can decide whether to hide that post. It also notices when you click the like or bookmark button on a post. All of this happens inside your browser and is not sent anywhere.

## What it stores

These are kept only in your browser's extension storage, on your device:

- your settings
- today's counts of posts checked and hidden
- the training model: up to 1,500 examples from posts you marked, liked or bookmarked, plus the weights fitted to them

Each example holds the author handle, the names of any writing patterns found, your label, and an embedding: a list of 384 numbers describing the post's meaning. The model also keeps one running total of the embeddings of every post you've scrolled past, which tells it what your feed is like on average. Xift doesn't keep any post's text, and the text can't be read back out of an embedding, though the embeddings and handles do amount to a rough record of what you marked.

## How to delete it

Click **Forget training** in the popup to delete the model. Removing the extension deletes everything it stored.

## Changes

If a future version changes any of this, this file will be updated in the same release.
