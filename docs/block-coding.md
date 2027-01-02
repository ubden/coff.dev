# Programs as blocks

A program can be looked at as text or as blocks. Both are the same program: **the text is the only thing that is stored**. The blocks are read from it each time, and a step on a block writes a few letters into the text. So nobody has to choose, and a program that came from anywhere can be opened as blocks.

Three promises follow from that.

- Looking changes nothing. A program that was read and written back is the same, letter by letter.
- A step changes only the lines it is about. Spaces, empty lines and comments elsewhere stay as they are.
- Nothing is hidden. What has no block of its own is a grey block that shows its letters, and it can be changed as text.

All of this is in `packages/tiles/`. The package knows neither React nor the desk. In the code a block is called a *tile*, because a *block* is already one of the [ready pieces](block-format.md) in `content/blocks/`.

| File | What is in it |
|---|---|
| `types.ts` | The contract: trees, kinds, steps. Start here |
| `read.ts`, `match.ts` | From the text to the tree |
| `change.ts` | One function for each kind of step |
| `check.ts`, `why.ts` | What a step may not break, and the words for it |
| `compose.ts`, `layout.ts`, `extend.ts` | The code of a new block, and where its lines go |
| `kinds.ts` | All blocks in their order, and the drawers |
| `kinds-pins.ts`, `kinds-control.ts`, `kinds-data.ts` | The blocks of every program: pins, loops, decisions, variables, sums |
| `kinds-words.ts`, `kinds-chip.ts`, `kinds-store.ts`, `kinds-net.ts` | Arduino: texts, bits and lists; what the chip can do beside its pins; EEPROM, Preferences and files; WiFi, web pages and Bluetooth |
| `kinds-things.ts`, `kinds-screens.ts`, `kinds-objects.ts` | Arduino: what an object of a library can do, such as a servo, a display or a sensor |
| `kind.ts`, `classes.ts` | Short ways to write many of those, and which class has which function |
| `bind.ts` | The blocks for one class, and the block for a line of code: what the parts on the desk are made with |
| `syntax.ts`, `grammars.ts`, `arduino.ts` | What has to be known about a language |
| `python/` | The grammar of Python, and the blocks that only Python has. See [below](#python) |
| `arms.ts`, `outside.ts` | Which arms hang below which block, and the `global` line that a function needs |
| `find.ts`, `names.ts`, `show.ts` | What a window asks for |

## Reading

```ts
const tree = read(text, 'arduino', kindsOfTheDesk);
```

`read` never fails. A half written program is read as far as it goes, and `tree.trouble` is the place of a bracket without its partner. The program of an example takes a few thousandths of a second, so a window can call it after every pause in typing. Hand over the same list of kinds again as long as it is the same: what was worked out for it is kept.

There are four languages: `arduino`, `python` (MicroPython), `microbit` and `pi` (Python 3). The last two are relatives of `python`. They use its grammar and its code, unless a kind has something of its own for them. A language without a grammar gives a single grey block.

A tree does not copy the program. Each tile says where its letters are.

- `id` is the way to a tile: `4.2` is the third line in the fifth block of the program, `4.2/0` its first else, `4.2:test` the value in its blank `test`, and `4.0:with.1` the second of many values. Ids are the same as long as nothing in front changes. After a step take the ids from the new tree.
- `fields` are the blanks of its sentence. A field has the letters in `text`, and the block that stands in it in `tile`. `silent` means that the program does not show it: the 1 of `x++`.
- `mouth` holds the lines in it, `arms` are else if, else and the cases of a switch.
- `notes` are its comments: those right above it, and the one behind it. They go where the block goes. `outer` is the block with its comments. A comment with an empty line below it is a block of its own.

The same value can be a block in a block, as deep as the calculation goes. Brackets around a value belong to it.

## Steps

```ts
const result = change(tree, { do: 'insert', kind: 'wait', at: { into: '4', at: 1 } }, 'en');
if (result.why) show(result.why[lang]);
else editor.put({ changes: result.changes }, text);
```

The tree knows its text, so the text is not handed over again. Nothing is changed in place. The last argument is the language of the person, for the names and texts that a new block brings along.

| Step | What it does |
|---|---|
| `insert` | A new block between others (`{ into, at }`) or in a blank (`{ tile, field }`). `fields` fills its blanks |
| `paste` | Lines that came from elsewhere: the clipboard, or a block that lay beside the program. Comments and names stay as they are |
| `move` | One block, or `count` of them from this one on |
| `remove` | In a blank, what a new block has there comes back. One of many values goes |
| `copy` | Right below, or to another place. What it makes gets a name of its own: `count2` |
| `set` | Something else in a blank, as the program writes it. What a person types (numbers, texts, letters, comments) is handed over as typed |
| `write` | The letters of a whole block, in the form that `codeOf` gives. This is how a grey block is changed |
| `note` | The comment above a block or behind it |
| `rename` | A name, everywhere it means the same |

The answer has the new `text`, the `changes` in the form of the editor, the new `tree`, and the `tile` that the step was about, to show it as chosen. The changes are as small as they can be. An empty list means that nothing had to change.

What happens without asking:

- A place without brackets gets them: `if (a) b();` with a second line. `{ a(); b(); }` is given a line for each block when one is added.
- Brackets are put around a value when it would mean something else without them, and not otherwise.
- A value that somebody has made is not lost. A block that is dropped on it takes it into its first blank: `not` on `a > 3` gives `!(a > 3)`. Two values that somebody has made change places when one is moved onto the other. A plain number is replaced.
- A new block takes names that the program has. When there is none that fits, it adds one: a variable at the top, a function at the end.
- A number that goes into the text of a Python command gets `str(...)` where the command takes nothing but a text.
- A new case gets a number that no other case has.
- New lines end like those of the file, with a tab or spaces in front as it has them.
- A comment never swallows a line. In Arduino a `//` that ends with a backslash takes the next line along, so such a comment is written as `/* ... */`.

A step that would break the program changes nothing. The answer is then `{ why }`, a text in Turkish and English that says what to do instead. This is the case for names that would be unknown or made twice, `setup()` and `loop()`, a library that is in use, `break` outside of a loop, a `return` that does not fit its function, a text where a number is needed, an open bracket, and the parts of a class, which are changed as text. What was broken before the step does not count, so a broken program can be mended with blocks. When the words speak of a line, `at` is a letter in it, so that a window can show the block to somebody who never looks at the text.

Whether a program builds is still for `build` of `packages/sketch` to say. It knows the board, its pins and the functions of each library. A window shows that result beside the blocks as it does beside the text. The one of this app also asks it before it lets a block go: when a program built, and would not build any more because blocks were put, moved, copied or taken away, the step is refused with the words of `build` (`sound.ts`). What a person types into a field is taken as it is, as in the editor.

## For the window

| Function | For |
|---|---|
| `offered(tree, family, isHere)` | The kinds for the drawer, those of the desk in front. `GROUPS` has the names of the drawers. Kinds with `offer: 'more'` go behind a button. In a program for ESP-IDF the words of Arduino are left out, and so is the drawer of the parts. `isHere` says whether the board has an object that is simply there, such as `Serial1` or `WiFi`: without it the blocks for it are left out |
| `sample(tree, kind, lang, fields)` | A new block as it would stand in this program, to draw it in the drawer. `fields` fills its blanks, as in `insert` |
| `sentence(kind, lang)` | The sentence in pieces: words, and blanks between them |
| `choiceOf(blank, code, speech)` | What a choice is called |
| `spoken(tree, tile, lang)` | The whole block as one line of words, for a screen reader |
| `sites(tree)`, `tileOf`, `fieldOf` | Every tile by its id, with its parent and its place |
| `tileAt(tree, letter)` | The block around the cursor of the text, and for a fault of the program the block that it belongs to |
| `codeOf(tree, id, count)` | The letters of a block, to change them as text. With `count` those of several blocks with their comments, to copy them |
| `beside(tree, text, isValue)` | Letters that are not in the program as a tree of their own, in which the names of the program are known |
| `goesTo(tree, code, shape, own)` | Says for each place whether these lines may go there, while somebody carries them |
| `namesAt(tree, letter, sorts)` | The names for the list of a blank `is: 'name'`, the nearest first. `fixed` names do not fit a blank that `changes` them |
| `givesOf(tree, tile)` | What a value is: a number, a text, true or false |
| `extend(tree, result, changes)` | A step together with lines that it needs elsewhere, as one change |

Five things are for the window to do.

- **The language.** A Python program is `microbit` on a chip of the family `microbit`, `pi` where `runsLinux(item)` says so, and `python` elsewhere. Further files of a program are read one by one, a `.h` or `.cpp` as `arduino`. Assembly and compiled programs have no blocks.
- **Pins.** This package does not know the board. A blank with `pin` says what the pin has to be able to do. Hand over a pin that is free and fits in `fields`, otherwise a new block has pin 13 or A0.
- **Lines elsewhere.** When the answer has `needs`, a library or an object is missing. `needs` has the form of the `Pieces` of a ready block, so `weave(tree.text, result.needs, way)` in `apps/desktop/src/code/weave.ts` puts them where they belong, and `extend(tree, result, woven.changes)` makes one step of both. Both are counted in the text before the step. One press on undo then takes back all of it.
- **Showing.** A field with `silent` can be filled in like the others. A blank that is not in the sentence is not shown. What stands in `text` comes from a file that may be from anywhere, so it is put into the page as text and never as HTML.
- **Old trees.** When somebody typed in the meantime, read again before the next step. A step is counted in the text of its tree.

## The window

It is in `apps/desktop/src/tiles/`, with texts and styles of its own. `parts/CodePane.tsx` shows it in place of the editor, or beside it. It stores no program: each step goes into the editor as letters, so undo, the history of the program, errors, running and loading know nothing about blocks.

| File | What is in it |
|---|---|
| `TilesPane.tsx` | Everything together: keys, steps, what is chosen |
| `work.ts` | From a wish of the person to one change of the text. No page is needed for it, and the tests run here |
| `walk.ts` | Where the arrows go, and the words for a screen reader |
| `carry.ts` | Pulling: what closes, where a gap opens, where the block would fall |
| `TileView.tsx`, `Sign.tsx` | One block, and the signs of the drawers |
| `Shelf.tsx`, `drawers.ts`, `finder.ts` | The shelf and its search, in both languages at once |
| `Fill.tsx`, `ask.ts`, `pins.ts` | What opens at a field: numbers, pins, names, colours, notes, lights |
| `loose.ts` | Blocks beside the program, and pieces that are kept |
| `sound.ts`, `here.ts` | Does the program still build after a step, and what the board of this desk has |
| `desk-kinds.ts` | The kinds of the parts that hang on this board |
| `view-choice.ts`, `ViewSwitch.tsx` | Blocks, code, side by side |

**Which view.** The last choice counts for the whole app. An [example](lesson-format.md) with `"view": "blocks"` opens as blocks, without changing that choice.

**Beside the program.** A block that is laid on empty ground leaves the program, and its letters go out of the text. It is kept on this computer, up to 24 of them for a program, and stands greyed with a sentence that says so. It is not in the file of the project, and it does not run.

**Where a new block goes.** Below the chosen block, or into it when it has a mouth. In front of a `return`, `break` or `continue` at the end, because nothing runs behind those. A ready piece that becomes several blocks is chosen as a whole, so that one press on Delete takes it away again. A word in the search also fills a blank: "smaller" gives the comparison with `<`.

**Undo.** It goes from the shelf and from the buttons as well as from the blocks. What was chosen stays chosen. When it is gone, the block above it or around it is chosen. The message of a step goes away with the next one.

**Keys.** The area has one place for the Tab key, and the arrows walk in it. The list is in the window itself, behind the button with the "i".

**Small screens.** The shelf comes up from below and lies over the page, and the keyboard of the phone stays away until somebody presses the search. The buttons for the size of the blocks are in the list of the row below.

**Files.** A text file that is dropped on the blocks is added to the program like one from the button with the plus.

**Speed.** Blocks that look the same are not drawn again, and a program of more than 250 blocks is drawn in two goes. While a block is pulled, nothing of React runs: `carry.ts` moves one layer and opens one gap. Do not use units of the container (`cqw`) in `tiles.css`. With them the browser works out the style of all blocks again at each move. The width stands in `--view`.

## For the parts on the desk

Parts bring their own kinds as the third argument of `read`. They stand in front of the others, so `digitalWrite(LED_PIN, HIGH);` becomes "switch on the red LED" when such a light hangs on that pin. Nothing else has to be done for recognising them.

```ts
const lamp: Kind = {
  id: 'led1.on',
  group: 'parts',
  shape: 'line',
  say: { tr: 'kırmızı LED ışığını yak', en: 'switch on the red LED' },
  code: { arduino: 'digitalWrite(LED_PIN, HIGH);', python: 'led.on()' },
  needs: { arduino: { top: 'const int LED_PIN = 13;', setup: 'pinMode(LED_PIN, OUTPUT);' } },
};
```

Nobody writes these kinds by hand. The app knows already what each part can do: the kits in `apps/desktop/src/code/links-*.ts` have the code for the names behind an `@`, and `partTiles` in `apps/desktop/src/code/part-tiles.ts` makes a kind from every action.

```ts
const kinds = partTiles(text, place, 'en', readyPieces);
const tree = read(text, 'arduino', kinds);
partOf(kind);                          // { uid, item, name }: the part that a block belongs to
weaveFor(text, result.needs, place);   // the lines that a new block needs elsewhere, for `extend`
```

- **The names are those of the program.** The kits follow a pin and an object through the program, so a light is known as `LED_PIN`, as `13` or as `lamps[2]`, and a servo as `arm` or as whatever somebody has called it. A new block speaks in the same way. Names for what is not there yet are chosen so that they are free.
- **A block of the language is used again where there is one.** `digitalWrite($pin, $state)` becomes the same kind with a list of parts in place of the pin. That is done by `known` and `kindsFor`. Two lights are then one block with a list, and changing the light changes one name in the text. Only an action that has no such block gets one of its own, with words from `apps/desktop/src/texts-part-tiles.ts`.
- **A part without a wire is offered too.** Its block brings a pin that is free and fits. The list says "(no wire)" until there is one.
- **The [ready pieces](block-format.md)** that fit the desk come as one block each. Once they are in the program they are the blocks that they are made of. So is an action with several commands.
- **While somebody writes** the list stays the same object as long as nothing in it has changed, and a program with a bracket missing keeps the kinds that it had.

A new action in a kit is a new block at once. If its words read badly as a sentence, add them to `TELLS` or `GIVES` in `texts-part-tiles.ts`, where the blanks are named too. The test `apps/desktop/test/part-tiles.test.ts` has a table with parts, their sentences and the lines that they write.

## A new kind

A kind is one entry in one of the files `kinds-*.ts`, or in a new file that `kinds.ts` puts into `KINDS`.

```ts
{
  id: 'change',
  group: 'data',
  shape: 'line',
  say: { tr: '{name} değerini {by} artır', en: 'change {name} by {by}' },
  blanks: { name: variable, by: { is: 'value', of: 'any', first: '1' } },
  code: {
    arduino: ['$name += $by;', { code: '$name++;', with: { by: '1' } }],
    python: '$name += $by',
  },
}
```

- The code says both how a block is written and how it is recognised. `$by` is a blank, `$$with` any number of values, `...` the lines in a mouth. A new block is written in the first way. All the others are only recognised, and stay as somebody wrote them.
- `with` names blanks that a way does not show. When somebody fills in such a blank, the line is written in the first way that has a place for it.
- The same blank twice means the same twice: `for (int $i = 0; $i < $times; $i++) { ... }`.
- Of several kinds that fit, the first one counts. What fits nearly everything stands at the end of `kinds-data.ts`, and a narrow kind has to stand in front of a wide one.
- A kind without code for a language does not exist in it.
- The sentence is a whole sentence that a child of twelve years understands, in Turkish and in English. It has no exclamation mark, and in Turkish it says "sen". A blank may stand at different places in the two sentences.
- `first` is what a new block has in a blank. The program must build with it.
- `look: 'tone'` or `look: 'color'` on a number opens the piano or the colours in its field.
- A blank for a name can say of which type it has to be: `like` is a pattern for the type, and `types` names the classes of a library. A kind with `types` is only offered when the program has such an object, or when a library brings one along, such as the names in `ready`. `takes` says how many values a function takes that is handed over. `make` is the line that makes one.
- A choice can have other ways to write the same in `also`: `13` for `LED_PIN`. One with `other: true` can be chosen but is not recognised, because the block is one of another kind then.
- `whole: true` on a blank for a value takes only what the program surely keeps as a whole number. It is for a sentence that would be wrong otherwise.
- `melts` is for a kind with several commands. It is offered as one, and what stands in the program then are the blocks it is made of.

What a class can do stands in `classes.ts`, with the number of values that each function takes. It is made from the tables of `packages/sketch`, so a library that is added there can have its blocks at once. A kind for an object names a family of classes, and `table` leaves only those in it that have the function of the line: a display that shows nothing but letters is not asked for a size of letters.

The tests in `packages/tiles/test/kinds.test.ts` run over every kind: whether its code can be read, whether a new block reads back as itself, and whether its sentence and its code have the same blanks. `arduino.test.ts` beside it has lines as people write them, with the kind and the sentence in both languages that have to come out: add one of yours there.

## Arduino

- **A word of a library is a block when its object is known.** `arm.write(45)` turns a servo because `arm` is a `Servo`, and `file.write(45)` writes into a file. So the same word can stand in several kinds, and the class of the object chooses.
- **What no kind knows is still a sentence.** A function of the program, of the core or of a library without kinds reads as "run ..." with a blank for each value, and a part of a struct as "x of p". Only what is no command of this sort is grey.
- **Nothing that an object cannot do.** A step that asks a light sensor for the humidity is refused, as the compiler would do it.
- **Whole numbers.** `%`, `<<`, `&` and their relatives refuse a number with a point, as the compiler does. `7 / 2` is 3 in Arduino, so the sign reads as "÷ (whole part)" where both numbers are whole.
- **LOW is said as LOW.** `!digitalRead(2)` reads as "pin 2 is LOW", and never as "not pressed": with a button to GND it is pressed then. Only the block of a part on the desk knows how the button is wired.
- **Structs and enums.** They are blocks with their names, and the fields of a `struct` stand in it as lines.

What is still grey: classes, `new`, pointers such as `*next`, templates, texts in the form `R"html(...)html"`, commands for the compiler such as `#if`, and functions without a name. The lines in them are blocks again where they can be. Of the lines of all Arduino examples, 98 to 99 in 100 have a block that is not grey.

## Python

One grammar reads the three that the app runs: MicroPython, the Python of a micro:bit, and Python 3 on a Raspberry Pi. The kinds are in `packages/tiles/src/python/`.

| File | What is in it |
|---|---|
| `words.ts`, `reader.ts` | From the letters to nodes |
| `names.ts`, `modules.ts` | Which names a program makes, what is known where, and what comes from a module |
| `kind.ts` | Short words for a table of kinds: `lines`, `values`, `arms`, `events` |
| `kinds-language.ts` | Loops, `try`, lists, texts, functions |
| `kinds-machine.ts`, `kinds-microbit.ts`, `kinds-pi.ts` | `machine`, `time` and their relatives; the `microbit` module; `gpiozero`, `RPi.GPIO` and the clock of a computer |

- **Shared first.** A block that means the same in Arduino is one kind with one sentence and a second code, so that somebody who changes the language finds it again. Only what Arduino does not have gets a kind in this folder.
- **Where a kind counts.** The code under `python` counts for `microbit` and `pi` too. An empty list there (`microbit: []`) says that this board does not have it. In the tables it is one word: `all`, `machine` (MicroPython alone), `small` (with the micro:bit), `large` (MicroPython and Python 3), `microbit` or `pi`.
- **Where a word comes from.** `from: 'time.sleep_ms'` asks for `from time import sleep_ms`. When the program has `import time` already, the block writes `time.sleep_ms(100)`, and nothing is taken twice.
- **Spaces.** The code of a kind is pushed in by two spaces for each step, in every language. In the program it gets the step that the program has: four spaces, two, or a tab. When a block goes elsewhere, its lines get the spaces of the new place. Lines inside of a text with three quotes stay as they are, because their spaces belong to the text.
- **An empty mouth** holds `pass`, shown as "do nothing". It comes by itself when the last line leaves, and goes when the first one is laid there.
- **Several commands in a line** (`a = 1; b = 2`) are several blocks. So are those behind a colon.
- **A variable of the program in a function.** When a block in a function gives it a value, the line `global count` comes by itself. Without it Python would make a new variable there, and nobody would notice.
- **The first line makes a variable.** `count = 0` is "new variable" where the name gets its first value, and "set" behind that.
- **The lights of a micro:bit** are a field of 5 rows: `Image("09090:99999:99999:09990:00900")` is drawn with clicks.
- **The terminal.** A Raspberry Pi has no serial monitor, so the blocks for `print` speak of its terminal. `kindsOf(speech)` in `kinds.ts` gives the kinds with the words of that board.

In `apps/desktop/src/code/part-tiles.ts` the parts on the desk speak Python as well: by the name of their object (`led.on()`), by the pin of a micro:bit (`pin1.write_digital(1)`) or of RPi.GPIO, and as one out of a list (`lights[0]`). What a micro:bit has on its own board stands below headings from `part-tiles-aboard.ts`.

What is still grey: `match`, `async with`, an `else` behind a loop, several marks above one function or a mark above a class, and the commands of a state machine of a Pico with their `.side(0)` and `[2]`. The lines in them are blocks again where they can be, and all of it runs as always.

## A new language

`grammars.ts` names one `Grammar` for each language. It is described in `syntax.ts`: how a program becomes nodes, which names it makes and where they are known, how texts and comments are written, and what may stand where. Everything else is shared.

The names of nodes are free, as long as a kind and the program are read by the same grammar. Some of them mean something to the shared part, and a new language has to use them for the same thing:

| Nodes | Meaning |
|---|---|
| `if`, `else-if`, `else`, `switch`, `case`, `default` | Blocks with arms. Nothing comes behind an `else`, and there is only one of them |
| `while`, `do-while`, `for`, `each` | Loops: `break` and `continue` work in them |
| `break`, `continue`, `return` | The commands with these names. What a `return` gives back is its kid |
| `function`, `class`, `space` | The type that a function gives back is its first kid, a node `type`. Leave it out when the language does not say it |
| `do` | A value that stands as a command, such as a call |
| `call`, `member` | The first kid is what is called, or what it belongs to |
| `name`, `number`, `text`, `texts`, `letter`, `items`, `paren` | Values that never need brackets around them. `texts` are several texts in a row |
| `param`, `one`, `type`, `none` | Pieces that are no blocks of their own: a value that a function takes, one of several variables, a type, nothing |
| `include`, `define`, `enum`, `make=`, `many` | Only for what Arduino programs have |
| `mouth` | The `...` in the code of a kind |
| `raw` | Nobody understands it. It becomes a grey block |

In Python the mouth of a block has the style `pushed`: its lines begin with more spaces. `idle` is `pass`, for a mouth that would be empty otherwise, and `calledEarly` is false, because a function has to stand above the line that calls it at the top.

Files come from anywhere. A grammar needs a limit for how deep it reads, as `within` in `arduino.ts` has one, and must come to an end on any text.

## What is settled and what may move

Settled, because several people build on it: everything in `types.ts`, the names and the arguments of what `index.ts` exports, the form of the ids, and that a step is refused rather than half done. New optional fields may be added to `types.ts`.

May still move: the ids and the sentences of the kinds, their order, the nodes of a grammar, how new lines are laid out, and the words of the messages. Do not write the id of a kind into a window, except `raw`, `raw-mouth`, `raw-value` and `note`.
