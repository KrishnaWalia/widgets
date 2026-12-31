# Iphone-widgets

Single-file iPhone home screen widgets for the [Scriptable](https://scriptable.app/) app, synced from the public `KrishnaWalia/Iphone-widgets` repository into iCloud Drive via `sync/SyncWidgets.js`.

## Repository Layout

```text
iphone-widgets/
├── widgets/              # One standalone .js file per widget
│   └── .gitkeep
├── sync/
│   └── SyncWidgets.js    # Run in Scriptable on iPhone to pull /widgets/*.js
├── .gitignore
└── README.md
```

## Widget Conventions

- **Runtime:** Single-file JavaScript using Scriptable APIs only (no DOM, npm, React, or Node modules).
- **Palette:** Background `#0f1115`, text `#ffffff`, accent `#7dd3a8`, muted `#8b93a1`.
- **Currency:** `₹`
- **Layout:** One primary number or message with at most two supporting lines.
- **Secrets:** Never commit API keys to this public repo; store them in Scriptable's `Keychain`.
- **Configuration:** Settings as constants at the top of each widget file.

## iPhone Setup (iCloud Web — No Token Needed)

1. **Upload `SyncWidgets.js` once via iCloud Web:**
   - Open [https://www.icloud.com/iclouddrive](https://www.icloud.com/iclouddrive) in your browser.
   - Open the **Scriptable** folder.
   - Upload `sync/SyncWidgets.js` directly into the **root** of `Scriptable/` (never inside a subfolder).

2. **Run on iPhone:**
   - Open the **Scriptable** app and wait for `SyncWidgets` to appear from iCloud.
   - Tap `SyncWidgets` to pull all `/widgets/*.js` files into `iCloud Drive/Scriptable/`. No GitHub token is required.

## Ongoing Workflow

- **With `SyncWidgets` (fastest):** Add or edit a widget in `/widgets`, commit and push to `main`, then tap `SyncWidgets` in Scriptable on your iPhone to pull the latest files.
- **Manual fallback (iCloud Web):** Upload any `/widgets/<Widget>.js` file directly into the root of `iCloud Drive/Scriptable/` at [https://www.icloud.com/iclouddrive](https://www.icloud.com/iclouddrive).

## Notes

- **Never commit secrets:** Because this repository is public, keep all API keys and tokens in Scriptable's `Keychain`.
- **Keep `.git` out of iCloud Drive:** Putting a Git repository inside iCloud Drive causes sync conflicts and repository corruption.
- **Root directory rule:** Scriptable only lists runnable `.js` files placed at the root of `iCloud Drive/Scriptable/`—subfolders are hidden from the app's script picker and widget configuration UI.
