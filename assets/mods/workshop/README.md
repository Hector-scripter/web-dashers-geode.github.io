# Geode Mod Workshop

## Uploading and moderation

Use the Geode menu's **Import Mod** button and select a ZIP. After importing it locally, confirm the prompt to submit it to the Workshop. Submissions stay private in R2 until a moderator reviews and publishes them.

The static game cannot store uploads itself. To enable submissions:

1. Install Wrangler and sign in to the Cloudflare account that will host the Worker.
2. Create the R2 bucket with `wrangler r2 bucket create web-dashers-mod-workshop`.
3. In `cloudflare/workshop-worker/wrangler.toml`, set `ALLOWED_ORIGIN` to the exact origin serving the game. Change `namespace_id` if `1001` is already used by another rate-limit binding in your account.
4. From `cloudflare/workshop-worker/`, deploy with `wrangler deploy`, then set a private moderator token with `wrangler secret put ADMIN_TOKEN`.
5. Copy the deployed Worker URL into `assets/scripts/utils/geode-workshop-config.js` as `window.GEODE_WORKSHOP_API_URL`, without a trailing slash. Deploy the site again.

Never put `ADMIN_TOKEN` in the website or repository. The Worker limits uploads to five per IP per minute, accepts ZIPs up to 12 MB, and only allows browser requests from `ALLOWED_ORIGIN`.

To moderate submissions, use the deployed Worker API with `Authorization: Bearer <ADMIN_TOKEN>`:

- `GET /admin/pending` lists submissions; when paginated, pass the returned `cursor` as a query parameter.
- `GET /admin/pending/<submission-id>.zip` downloads a submission for inspection.
- `POST /admin/publish/<submission-id>` makes the reviewed package available in the Workshop.
- `POST /admin/reject/<submission-id>` permanently deletes a rejected package.

Inspect the package's JavaScript before publishing. Approved packages appear in `GET /catalog`, and the game downloads them from `GET /mods/<mod-id>.zip`.

## ZIP package format

Each ZIP must contain a root-level `mod.json` and the JavaScript entry file named by `entry` (defaults to `index.js`):

```json
{
  "id": "example-mod",
  "name": "Example Mod",
  "description": "A short description.",
  "author": "Mod author",
  "version": "1.0.0",
  "entry": "index.js"
}
```

The Workshop accepts one JavaScript entry file per package. IDs must use lowercase letters, numbers, and hyphens; keep ZIPs at or below 12 MB and the entry file at or below 2 MB. Mods run JavaScript in the game page, so only share code you have permission to distribute and expect moderators to inspect it before publishing.
