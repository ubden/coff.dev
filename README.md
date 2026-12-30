# Coff.dev

An open source electronics lab for Windows, macOS and Linux. Place real boards and parts, wire them, write code, run the circuit, and connect the real board on your desk.

[Türkçe](README.tr.md)

> **Status: early development.** There is nothing to download yet. The list below is what we are building, not what works today.

## What we are building

- **Real boards and parts.** Drawings of actual products. Every pin and chip can be clicked and explains itself, with its limits and the source of each value.
- **A real circuit.** Pins are voltage sources with resistance, so current, short circuits and 5 V / 3.3 V mistakes show up.
- **Your own board, live.** Plug a board in over USB and see its pins light up on the drawing.
- **Works offline.** Compiling and simulating happen on your computer, without an account.
- **2D and 3D.** The same project as a bench drawing or as a moving robot.
- **Fault finding.** Rules that point at the wiring or code mistake, with an optional AI explanation.
- **Turkish and English** from the first day.

## How it is built

The simulation engine is written in Rust. The interface uses Tauri, React and TypeScript. Several open source microcontroller engines sit behind one interface, so each board family can use the one that fits it best.

## Repository

| Path | Contents |
|---|---|
| `data/` | Candidate boards and parts, not yet verified |
| `tools/` | Repository rules and helper scripts |

More folders appear as the work reaches them.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## License

| What | License |
|---|---|
| Code | [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), your choice |
| Drawings and lessons | [CC BY-SA 4.0](LICENSES/CC-BY-SA-4.0.txt) |
| Pin and part data | [CC0 1.0](LICENSES/CC0-1.0.txt) |

Board and part names belong to their owners. They are used only to say which product a drawing or a value describes. Coff.dev is not affiliated with or endorsed by those companies.

Made by Ubden®. Contact: support@ubden.com
