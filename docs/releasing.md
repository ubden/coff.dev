# How a version is released

The program in the window is the page in `apps/desktop/src`. The window around it is in `apps/desktop/src-tauri`: it opens boards on USB, saves files, opens links in the browser and installs updates. A page in a browser does without it.

## Each time

1. Write what is new at the top of [CHANGELOG.md](../CHANGELOG.md), under `# 0.2.0` with the parts `## Türkçe` and `## English`. The program shows the part in the language of the person, so write it for people who use Coff.dev, not for people who build it.
2. Set the same version in `apps/desktop/package.json`.
3. Start [packages.yml](../.github/workflows/packages.yml) by hand (`gh workflow run packages.yml`). It builds the packages, installs them on Windows, macOS and Linux, opens the program and a circuit file, and lets it update itself. Nothing is published. Look at its pictures.
4. Tag the commit `v0.2.0` and push the tag. [release.yml](../.github/workflows/release.yml) checks everything, builds the packages and puts them into a **draft**. If a system fails, run that job again while the release is still a draft.
5. All four systems are green? Install the draft on a clean computer and try it.
6. Publish the draft. [channels.yml](../.github/workflows/channels.yml) writes the channels, and installed programs find the new version within four hours.
7. On a computer with the version before, open the page About and update. If that fails, take `preview.json` and `stable.json` out of the files `channels-before` of the workflow run and put them back into the release `updates`, so that nobody else gets it, and release a new version. A version that is out is never replaced.

Versions before 1.0.0 and versions with a `-` are previews. They go to the preview channel only.

| Package | For |
|---|---|
| `Coff.dev_…_x64-setup.exe` | Windows 10 and 11 |
| `Coff.dev_…_aarch64.dmg`, `…_x64.dmg` | macOS 13.3 and newer, Apple and Intel chip |
| `Coff.dev_…_amd64.AppImage`, `.deb`, `.rpm` | Linux with an x86-64 processor, Ubuntu 22.04 or a system as new |
| `coff-dev-….vsix` | The [extension for VS Code](vscode.md) |
| `Coff.dev.msix`, in the files of the workflow run | Microsoft Store |
| `winget`, in the files of the workflow run | winget |

## How updates find their way

`preview.json` and `stable.json` are files of the release `updates`, which is not a version. The program asks for one of them, eight seconds after the start and then every four hours, downloads the installer, checks its signature and waits for the person. Projects are saved before it closes and come back afterwards. The switches are on the page About.

## The page

[pages.yml](../.github/workflows/pages.yml) writes the page of the project after each push to `main` and after each release. The preview in the browser is the same program, built with `VITE_SITE=../`. For a look on your own computer run `VITE_SITE=../ npm run build`, then `npm run site`, and serve `site/dist`.

## Set up once

| What | Where |
|---|---|
| Versions of the crates | `apps/desktop/src-tauri/Cargo.lock`, changed with `cargo update` |
| Public key for updates, made with `npx @tauri-apps/cli@2.13.1 signer generate -w <file outside of the repository>`. Without `-w` it shows the private key on the screen | `plugins.updater.pubkey` in `tauri.conf.json` |
| Private key and its password | secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` of the environment `release`, which only tags `v*` may use |
| Identity in the Microsoft Store | variables `STORE_NAME`, `STORE_PUBLISHER`, `STORE_PUBLISHER_NAME`, from "Product identity" in Partner Center |

The licences of all packages of others stand on the page About. `tools/crates.ts` collects those of the Rust packages while the program is built, and stops the build if one has no text.

The private key never enters the repository. **If it is lost, no installed program can be updated again**, so keep a second copy in another place. `node tools/release.ts check v0.2.0` says what is still missing.

## The window on your own computer

You need [Rust](https://rustup.rs), on Windows the C++ build tools of Visual Studio, on a Mac Xcode, on Linux the packages in [checks.yml](../.github/workflows/checks.yml). In `apps/desktop`:

```sh
npx @tauri-apps/cli@2.13.1 dev
npx @tauri-apps/cli@2.13.1 build --no-bundle
```

## The stores

**winget.** The first version is sent by hand: take the files `winget` of the workflow run, check them with `winget validate`, and open a pull request at [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs). Later versions go the same way.

**Microsoft Store.** Upload `Coff.dev.msix` in Partner Center. The Store signs it and brings the updates, so this version does not look for its own. Its number is one higher in front, because the Store takes no 0 there: 0.2.0 is 1.2.0.0.

**Signatures of the systems.** The installers are not signed with a certificate of Windows or Apple yet. Windows shows a warning, and a Mac wants a permission in its settings.
