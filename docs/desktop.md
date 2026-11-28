# Arctix Image desktop app

The desktop app is the web app inside a native window: [Tauri 2](https://v2.tauri.app/) with
Windows' built-in WebView2, which is Chromium-based, so WebGPU and background removal work. The
shell lives in `apps/image/src-tauri`.

## How updates reach installed copies

1. A push to `main` that changes the app (`apps/`, `packages/`, `tools/birefnet/`, or the lockfile)
   starts `.github/workflows/release.yml`.
2. GitHub Actions typechecks, runs the tests, and builds the installer with version
   `0.3.<run number>`, so every build is newer than the last.
3. The installer is signed with the updater key and published as the **latest** GitHub release,
   together with `latest.json`.
4. On launch, the app reads
   `https://github.com/sercedd/Arctix/releases/latest/download/latest.json`. If a newer version
   exists, it downloads it in the background and shows **Restart to update**. Unsaved work goes to
   autosave first and is offered for recovery after the restart.

The app only installs updates signed with the matching key. The public key is in
`tauri.conf.json` (`plugins.updater.pubkey`).

## One-time setup

The updater key pair was generated locally:

- Private key: `%USERPROFILE%\.tauri\arctix-updater.key`. **Keep it secret and back it up.**
  If it is lost, installed copies can no longer accept updates and must be reinstalled by hand.
- Public key: `%USERPROFILE%\.tauri\arctix-updater.key.pub` (already in `tauri.conf.json`).

Add the private key to GitHub so Actions can sign builds:

1. Open the private key file in a text editor and copy its entire contents.
2. On GitHub: **Settings → Secrets and variables → Actions → New repository secret**.
3. Name it `TAURI_SIGNING_PRIVATE_KEY`, paste the contents, and save.

The key has no password, so no password secret is needed.

## Background-removal model

The model is not bundled; that would add about 340 MB to every update. On first use the app
downloads it from the `models-birefnet-v1` GitHub release (`src-tauri/src/models.rs`), checks each
file against a pinned SHA-256, and caches it in `%LOCALAPPDATA%\com.arctix.image\models`. The
release workflow creates that release automatically, once, using `tools/birefnet/build.py`.

## Local builds

```sh
npm run desktop:dev      # native window + Vite hot reload
npm run desktop:build    # needs TAURI_SIGNING_PRIVATE_KEY set (key contents or path) to sign updater files
```

The installer is written to `apps/image/src-tauri/target/release/bundle/nsis/`.
