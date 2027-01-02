# Coff.dev in a school

Coff.dev needs no account and no internet. What somebody builds stays on that computer, in the program or the browser of that person. This page is for whoever sets up the computers of a class.

## In the browser, without installing anything

Open the page of Coff.dev in Chrome, Edge, Firefox or Safari. It is the same program. To keep the assistant away, use the address with `?assistant=off` as the bookmark of the class, see [Locks for schools and families](assistant.md#locks-for-schools-and-families).

A school can also put the page on a server of its own. `VITE_SITE=../ npm run build` and then `npm run site` make the folder `site/dist`; any web server can give it away.

## Installing without questions

Take the files of a [release](https://github.com/ubden/coff.dev/releases) on a USB stick or in a shared folder. No other download is needed.

| System | Command |
|---|---|
| Windows | `Coff.dev_…_x64-setup.exe /S` |
| macOS | Open the `.dmg` and copy Coff.dev into the folder Applications |
| Ubuntu, Debian | `sudo apt install ./Coff.dev_…_amd64.deb` |
| Fedora, openSUSE | `sudo dnf install ./Coff.dev-….rpm` |

On Windows the program goes into the account of the person who runs the command, and no administrator is needed. Where every pupil has an account, let the command run at the first login. To take the program away without questions, run `uninstall.exe /S` in its folder.

The window uses WebView2 of Microsoft. Windows 11 has it, and so has a Windows 10 that gets its updates. On other computers the installer loads it from the internet. Without internet, run the "Evergreen Standalone Installer" from Microsoft first.

Installed programs look for a new version every few hours. The switch for that is on the page About.

## Circuits of the class

Put circuits into this folder, and everyone who uses the computer finds them on the first page under "Circuits of the class". Whoever opens one gets a copy. The file stays as it is.

| System | Folder |
|---|---|
| Windows | `C:\ProgramData\Coff.dev\circuits` |
| macOS | `/Library/Application Support/Coff.dev/circuits` |
| Linux | `/etc/coff.dev/circuits` |

They are `.coff` files, as **Save** makes them. Names that begin with a number stand in that order: `1 Blinking light.coff`, `2 Traffic light.coff`. The program looks into the folder when it starts and shows 300 circuits at most, each up to 8 MB.

In a PowerShell that was started as an administrator, from a USB stick for example:

```powershell
Remove-Item -Recurse -Force C:\ProgramData\Coff.dev -ErrorAction Ignore
New-Item -ItemType Directory C:\ProgramData\Coff.dev\circuits
Copy-Item .\circuits\*.coff C:\ProgramData\Coff.dev\circuits
icacls C:\ProgramData\Coff.dev /inheritance:r /grant "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-545:(OI)(CI)RX"
```

The first line takes away what was there before, because on Windows everyone may make a folder in `C:\ProgramData` and then owns it. The last line lets everyone read the folder and only administrators write in it.

To lock the assistant as well, add this before the last line:

```powershell
New-Item -ItemType File C:\ProgramData\Coff.dev\assistant-off
```

On macOS and Linux only an administrator can write there anyway.

## One account for many pupils

Projects belong to the account of the system. When a whole class uses the same one, everyone sees the projects of everyone. Let the pupils save their circuit as a file on their own USB stick or network drive at the end of the lesson, and remove it from the list on the first page.
