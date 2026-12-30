# How a version is released

The program in the window is the page in `apps/desktop/src`. The window around it is in `apps/desktop/src-tauri`: it opens boards on USB, saves files, opens links in the browser and installs updates. A page in a browser does without it.

## Each time

1. Write what is new at the top of [CHANGELOG.md](../CHANGELOG.md), under `# 0.2.0` with the parts `## Türkçe` and `## English`. The program shows the part in the language of the person, so write it for people who use Coff.dev, not for people who build it.
2. Set the same version in `apps/desktop/package.json`.
3. Tag the commit `v0.2.0` and push the tag. [release.yml](../.github/workflows/release.yml) checks everything, builds the packages and puts them into a **draft**.
4. Install the draft on a clean computer and try it. On the page About, update to it from the version before.
5. Publish the draft. [channels.yml](../.github/workflows/channels.yml) writes the channels, and installed programs find the new version within four hours.

Versions before 1.0.0 and versions with a `-` are previews. They go to the preview channel only.

| Package | For |
|---|---|
| `Coff.dev_…_x64-setup.exe` | Windows 10 and 11 |
| `Coff.dev_…_aarch64.dmg`, `…_x64.dmg` | macOS 12 and newer, Apple and Intel chip |
| `Coff.dev_…_amd64.AppImage`, `.deb`, `.rpm` | Linux |
| `Coff.dev.msix`, in the files of the workflow run | Microsoft Store |
| `winget`, in the files of the workflow run | winget |

## How updates find their way

`preview.json` and `stable.json` are files of the release `updates`, which is not a version. The program asks for one of them, eight seconds after the start and then every four hours, downloads the installer, checks its signature and waits for the person. Projects are saved before it closes and come back afterwards. The switches are on the page About.

## Set up once

| What | Where |
|---|---|
| Public key for updates | `plugins.updater.pubkey` in `tauri.conf.json` |
| Private key and its password | secrets `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` |
| Identity in the Microsoft Store | variables `STORE_NAME`, `STORE_PUBLISHER`, `STORE_PUBLISHER_NAME`, from "Product identity" in Partner Center |

The private key never enters the repository. **If it is lost, no installed program can be updated again**, so keep a second copy in another place. `node tools/release.ts check v0.2.0` says what is still missing.

**winget.** The first version is sent by hand: take the files `winget` of the workflow run, check them with `winget validate`, and open a pull request at [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs). Later versions go the same way.

**Microsoft Store.** Upload `Coff.dev.msix` in Partner Center. The Store signs it and brings the updates, so this version does not look for its own. Its number is one higher in front, because the Store takes no 0 there: 0.2.0 is 1.2.0.0.

**Signatures of the systems.** The installers are not signed with a certificate of Windows or Apple yet. Windows shows a warning, and a Mac wants a permission in its settings.
