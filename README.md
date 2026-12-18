# Singular Videos

https://singularvideos.com: a public gallery of small videos, with search, tags and an admin page. It runs on Cloudflare:
a Worker (`src/`), static pages (`public/`), a D1 database and an R2 bucket, all named `natural-gallery`.
Plain JavaScript, no build step.

## Commands

Needs Node 22.19 or later (`nvm use`) and `npm install`.

| | |
|---|---|
| `npm run dev` | run locally at http://localhost:8787, with a local database and bucket |
| `npm test` | end-to-end tests against a temporary local copy |
| `npm run deploy` | update the database schema and publish |
| `npm run seed -- --prepare` | download and convert the sample videos. Needs ffmpeg |
| `npm run seed -- --local` | add them locally (`--remote`: to the live site) |

## Administrators

Everyone signs up as a normal user. To make someone an administrator, once they have signed up:

    npx wrangler d1 execute natural-gallery --remote --command "UPDATE users SET role='admin' WHERE email='someone@example.com'"

Emails are not verified, so first make sure that the account really belongs to that person.
Use `--local` instead of `--remote` for the local copy.

There is no password recovery yet. To start over, delete the user's row in `users` and sign up again.

## Videos

MP4, WebM or MOV, up to 95 MB (Cloudflare refuses requests over 100 MB). Files are stored as uploaded,
so prefer MP4 (H.264), which plays in every browser. Thumbnails are made in the admin's browser.

The sample videos in `seed/videos.json` come from Wikimedia Commons and are public domain or CC BY.
Author, licence and source are in each one's provenance.

## Stats

The admin page shows visitors per day, the tags chosen most and the videos opened most. `src/stats.js` counts them
without cookies: a visitor is a hash of IP address and browser with a random salt that is deleted the next day.
Administrators and known bots are not counted. Days are in Madrid time.

## Legal pages

`public/terms.html`, `privacy.html`, `cookies.html` and `copyright.html`. Update them when the site starts to
store or share other data (analytics, email sending, public uploads...). The contact address is contact@singularvideos.com.
