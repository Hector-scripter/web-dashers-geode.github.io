# Geode Mod Workshop catalog

The public catalog is `catalog.json`. Each reviewed package entry points to a ZIP stored under `mods/`:

```json
{
  "id": "example-mod",
  "name": "Example Mod",
  "description": "A short description.",
  "author": "Mod author",
  "version": "1.0.0",
  "url": "assets/mods/workshop/mods/example-mod.zip"
}
```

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

The workshop accepts one JavaScript entry file per package. Keep ZIPs at or below 12 MB and the entry file at or below 2 MB. To submit a mod, fork the repository, add the ZIP under `assets/mods/workshop/mods/`, add its metadata to `catalog.json`, and open a pull request. Maintainers review submissions before publishing. Mods run JavaScript in the game page; submit only code that has been reviewed and that you have permission to share.
