# Candidate lists

These two files are the starting point for the catalogue. **They are candidates, not supported products.** A board or part counts as supported only after it has its own folder and passes its own test.

| File | Rows | Collected |
|---|---|---|
| `boards.csv` | 227 boards | 30 December 2026 |
| `parts.csv` | 4,787 parts: 3,419 components and 1,368 brand modules | 30 December 2026 |

## Known problems

- A check of 25 part rows found 6 with a wrong source or package. Expect errors elsewhere too.
- 78 source links were dead on the day of the check.
- The package column is wrong in at least 55 rows, and some rows name the wrong behaviour.
- Some components are really modules, and some rows are the same part with another suffix.
- Plain resistors, capacitors, inductors, batteries, breadboards and measuring instruments are missing.
- Category and behaviour names are still partly Turkish. They get their final names when a part moves into the catalogue.

## Columns

`boards.csv`

| Column | Meaning |
|---|---|
| `pin_source`, `drawing_source` | Project or files that the pins and the drawing can be taken from |
| `source_license` | License of those sources |
| `drawing` | `auto`: made from the maker's design files, `partial`: needs manual work, `manual`: drawn by hand |

`parts.csv`

| Column | Meaning |
|---|---|
| `kind` | `component`: a single part, `module`: a brand's board built around parts |
| `behaviour` | Behaviour model the part would share with similar parts |
| `goal` | `simulate`: runs in the simulation, `guide`: pins, wiring checks and instructions, `drawing`: drawing only |
| `source` | Page or file that shows the part exists |
