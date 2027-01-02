# Coff.dev in VS Code

The extension opens a circuit as a drawing inside of [VS Code](https://code.visualstudio.com) and runs it there. The programs stay files of their own, and you write them in VS Code. It is the same program as in the browser: the same boards, parts, examples, oscilloscope and 3D view, and it works without the internet.

## Install it

The extension is not in the Marketplace yet. Build it from a copy of this repository, with [Node.js](https://nodejs.org) 24 or newer:

```sh
npm ci
npm run vscode
code --install-extension apps/vscode/dist/coff-dev-0.1.0.vsix
```

Or download it ready made: each run of [Checks](https://github.com/ubden/coff.dev/actions/workflows/checks.yml) keeps the file `coff-dev-vsix` for a few days. In VS Code choose **Extensions**, the menu with the three dots, **Install from VSIX…**

## Use it

- **Coff.dev: New circuit** in the command palette makes a folder with an empty circuit. It is in the menu of a folder in the Explorer too.
- A file that ends with `.coff` opens as a drawing. For its text, right click on the tab and choose **Reopen Editor With…**, **Text Editor**.
- Open the `.ino` or `main.py` beside it. Each letter reaches the circuit at once, also before you save.
- What does not fit the wires, for example a pin where nothing is connected, stands in the list of problems of VS Code and under the line.
- A new, empty file with a name that ends with `.coff` becomes an empty circuit when you open it.
- Example circuits: **Menu**, **Examples**. Into an empty circuit an example goes by itself. Otherwise the window asks whether it shall take the place of what is in the file.

With another editor, or without the extension, take **Work in a folder** in the program or in the browser: the desk then follows the files of a folder, whoever changes them. See [project-format.md](project-format.md#working-in-a-folder).

## What is written where

| File | What happens to it |
|---|---|
| `circuit.coff` | The circuit in the form of [a folder](project-format.md#the-folder). The programs lie next to it |
| `uno/uno.ino`, `pico/main.py`, `libraries/…`, `chips/…` | Written when you change them in the window. They keep the name and the folder that you gave them |
| `alarm.coff`, any other name | The circuit and its programs in one file |

What you change in the window is saved as soon as you pause, and at the latest when you leave the window. A file that is open in VS Code and not saved yet keeps waiting for you: it gets the new text and stays unsaved. Undo inside of the window belongs to the circuit, undo in a text to that text. A file keeps its ends of lines and its letters, also when it comes from an old editor that did not write UTF-8 yet.

Nothing but the files of the circuit is written. Text files that you put into the folder of a program belong to that program. When a board goes away, they go to the recycle bin together with it; pictures and other files stay. On another computer, over SSH for example, there is no recycle bin, and VS Code asks before it deletes something.

You may work in the drawing and in a program at the same time. Only when the same file was changed on both sides, the window asks which one shall stay, and one undo brings the other back.

When a program is not where the circuit looks for it, because its folder has another name now or the file cannot be read, the window names it and writes nothing until it is there again. To rename a folder, change its name in `circuit.coff` too.

## What does not work there

- Boards on USB. VS Code gives its windows no way to them. Load the program with the Arduino IDE, or open the folder in the program or in the browser, see [real-board.md](real-board.md).
- Your own camera in front of a camera of the circuit. Drawn scenes work.
- The serial monitor of VS Code. What a program prints appears inside of the window.

The [assistant](assistant.md) and the way to the [real internet](network.md) work as in a browser.

## How it is made

`apps/vscode/src/extension.ts` is the side of VS Code and uses nothing but its public interface, so it also works for folders on another computer. `link.ts` decides which files belong to a circuit and never writes over something that the window has not seen. `apps/desktop/src/host/` is the side of the window. `build.ts` builds both and packs them, without further tools.
