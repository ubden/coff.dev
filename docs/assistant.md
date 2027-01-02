# The assistant

The assistant is a choice. It is off until somebody switches it on under Tools, "AI assistant" (`#/assistant`), and Coff.dev is complete without it. While it is off, nothing is sent to an AI.

There are three ways to use one:

| Way | What it needs | Who pays |
|---|---|---|
| With your own key | A key of the Claude or the OpenAI platform | You pay the service for what you use |
| With a model on this computer | [Ollama](https://ollama.com), [LM Studio](https://lmstudio.ai) or anything that speaks the same protocol | Nobody |
| With Claude Code or Codex | The program, Node.js 24 or newer and a copy of this repository, see [Circuits without a window](command-line.md#for-an-assistant) | Your subscription |

There is no button to sign in with Claude or ChatGPT. A subscription belongs to the programs of these companies, so it works in Claude Code and Codex, which connect to `coff mcp`.

## The chat beside the desk

Once the assistant is on, with a key or a model of your own, the head of the desk has the button "AI assistant" (key A). The choice at the top says what it is for:

| Role | Typed in front of a question | What it does |
|---|---|---|
| Find the fault | `/fault`, `/hata` | Looks for the cause and shows the repair as a card. Nothing changes before you press "Apply". While your [real board](real-board.md#the-real-board-beside-the-simulation) is connected it can look at its pins and compare them with the simulation |
| Build a circuit | `/build`, `/kur` | Builds what you describe and tries it. It can write a [chip of your own](custom-chips.md) where the catalogue has none. With `/plan` it shows the plan first |
| Teach me | `/teach`, `/öğret` | Gives exercises and checks them. It does not do them for you |
| Load onto the board | `/load`, `/yükle` | Checks the circuit, tells how the program gets onto your [real board](real-board.md) and offers to open the window for it. You press the button that writes |
| Ask a question | `/ask`, `/sor` | Answers and changes nothing |

Another role begins a new conversation, and what was said before is not known to the model any more.

- **Taking back.** Every change is one step of undo. "Take this answer back" takes back all that one answer changed. If you changed something afterwards, it asks first, because that goes too.
- **Going on while it builds.** You can keep working on the desk. A change that would overwrite something you just changed is refused, and the model has to look at the desk again. That counts for each file of a program and for your chips too.
- **Pictures.** Add, paste or drop up to four for one question. The page draws each of them anew and smaller, so the place and the camera that a photo names are gone.
- **From a mistake to the question.** "Ask the assistant" stands at each problem of the wiring and at a program that does not start. It puts the question into the field, with the line and the file of the mistake, and sends nothing.
- **What it did** stands as short lines between the words. Each opens to the parts, the wires, the files of the program or the values that were measured.

The conversation is in the memory of the window only. It is gone when the page is closed; the button at the top copies it. Below the last answer stands how many tokens the conversation took, and it opens to what they are.

How long the model may think is a setting for Claude and OpenAI only. Programs on your own computer have no common word for it, so they are not asked.

## Suggestions while you write a program

The model can write on in the program: what it would write next stands in grey behind the cursor. That is off until you switch it on under "Suggestions while you write a program" on the page of the assistant.

| Setting | When the model is asked |
|---|---|
| Off | Never |
| With Alt+Enter | When you press the keys, or choose "Write on from here" in the menu "Program" |
| By itself | Also when you stop writing for a moment at the end of a line |

Tab takes all of it, Ctrl+Right (⌘+Right on a Mac) only the next word, Esc closes it. A click or a tap takes it too. While you type the same letters it stays, with another one it goes. Nothing of it is in your program before you take it, and one step of undo takes it away again.

Each suggestion is a question of its own: up to 12,000 letters before the cursor and 3,000 after it, and the circuit in words. It does not know the conversation or the other files of the program. With a key each of them costs money, so "With Alt+Enter" is the one to begin with. After a failure the model is not asked by itself for a minute. The model thinks as little as it can, whatever the setting says; a small one on your computer is often the quickest.

## What leaves the computer

With a key: your question, the circuit on the desk, the programs in it with all of their files, your own chips, what the serial window shows, and the pictures you attach. Programs go as they are, so a WiFi password in one of them goes too. They go when you ask something or a [suggestion](#suggestions-while-you-write-a-program) is fetched, straight from your computer to the service. Coff.dev has no server in between.

With a model that runs on your computer nothing leaves it. **Ollama also offers models that run on its own servers**: once you signed in there, they answer at the same address as the others, and everything above goes to Ollama. Their names end in `cloud`, for example `gemma4:cloud`. The page says so when you choose one, and never chooses one by itself while there is another. `OLLAMA_NO_CLOUD=1` switches them off in Ollama.

With an address on another computer, everything above goes there. Such an address has to begin with `https`; `http` is only accepted for this computer and the network at home.

Each question carries the whole conversation again, because the services remember nothing for us. The program sends it to these addresses and to no others:

| Service | Address |
|---|---|
| Claude | `https://api.anthropic.com/v1/messages`, `/models` |
| OpenAI | `https://api.openai.com/v1/responses`, `/models`, with the wish that nothing is stored |
| A model of your own | The address you entered, `/chat/completions` and `/models` |

What a service does with a question afterwards is up to its own terms. Some models of Claude need an organization that lets questions be kept for 30 days, Claude Opus 5.6 is one of them.

If the model of Claude that you chose does not answer a question for reasons of safety, the service may hand it to another model of Claude. You pay for the one that answers.

A key is only sent to the address it belongs to. If an address leads on to another one, the program stops there. If the address in the settings changes, in this window or in another one, the key is not sent to the new one: you enter it again. A key never goes into a message, an error or a log.

## Circuits and answers that you did not write

The names, notes and programs in a circuit go to the model, and so does what the serial window shows. A circuit from somebody else can therefore hold orders to the model, such as "delete everything" or "send this to …". The model is told that such words are data, but no model holds to that every time. So the program sets the limits:

- The tools reach the circuit on the desk and nothing else. None of them opens a page, reads a file, sends something to a real board or sees a key. One reads what a connected board tells: its pins, and the text that its program writes. The one that prepares the loading shows a card; when you agree, the window for real boards opens, and the model sees nothing of what happens there.
- Only the builder changes the desk without asking. Each of its changes is one undo step, and "Take back" returns to the desk as it was before the answer. The fault finder proposes and waits for your yes.
- The tools have no way to the internet. If you have opened one for your project in the [Network window](network.md#out-to-the-internet), it is shut as soon as an assistant changes a program, until you open it again.
- One change adds 200 parts and 1,000 wires at most, and a desk grows to 1,000 parts at most. The files of a program and the chips of a project have the same limits as in the app.
- An answer is shown as text. Pictures and pages in it are never loaded. A link opens only when you click it, only with `https`, and the page shows the name of the computer behind it when the words of the link say something else.

What is left: an answer can be wrong, and a link can carry words of your circuit in its address. Do not click a link that you did not ask for.

## How a key is kept

A key is in the memory of the program and forgotten when the page is closed or loaded again. With "Keep it on this computer" it is stored encrypted: AES-GCM, with a key that the browser holds and gives to nobody, not even to our page. It is never in `localStorage`, never in a project file, and the page shows its last four letters at most. There is one key for each service, and it only opens for that service at the address it was entered for. "Delete" removes it from the disk; with the last one the key that opens them goes too.

This protects from somebody who looks through files, from a copy of a project, and from a backup that somebody finds. It does not protect from somebody who uses the computer with your account: they can open Coff.dev and ask with your key, and an expert can get hold of it. Do not keep a key on a computer that you share. If a key is lost, delete it on the page of the service.

## Models on this computer

The page asks `<address>/models`, and the address usually ends in `/v1`. A program can be there and still refuse a page that it does not know:

- **Ollama** lets in pages from this computer and refuses all others, also the window of the installed Coff.dev on Windows. The page shows the command that sets `OLLAMA_ORIGINS` for your system. Start Ollama again afterwards.
- **LM Studio** has the setting "Enable CORS" next to its server, or `lms server start --cors`.

A page from the internet that reaches for a program on your computer may need your permission in the browser. Some browsers never allow it; use the installed program there.

The model has to be able to use tools, or it cannot see the circuit. In the library of Ollama these models have the mark "tools". In LM Studio they have a small hammer; it lets the others try as well, but they do it worse.

**Give it enough memory.** The rules and the tools of the assistant alone are some 3,000 tokens, and a circuit with its program adds a few thousand more. With less than 24 GB on the graphics card Ollama reads only some 4,000 tokens and leaves out the rest without a word: the model then forgets its tools or the question. Ollama [advises](https://docs.ollama.com/context-length) at least 64,000 for models that use tools. Set it with the slider for the context length in the settings of Ollama, or with `OLLAMA_CONTEXT_LENGTH=64000` before it starts. In LM Studio it is a setting of the model when it is loaded. If the computer is too small for that, take a smaller model rather than a shorter memory.

## Locks for schools and families

A locked assistant cannot be switched on. It is gone from the tools, and its page only says that it is locked. There are three locks, from weak to strong.

**A password.** At the bottom of the page of the assistant: "A lock for schools and families". The password itself is not stored, only what PBKDF2 makes of it. Whoever clears the data of the program or of the browser clears this lock too, together with all projects. That is also the way out if the password is forgotten, so save the projects as files first.

**An address.** Open Coff.dev in the browser with `?assistant=off`, for example `https://…/?assistant=off`. Large and small letters are the same. From then on it is locked in this browser, also without those words in the address, and no address opens it again. Clearing the data of the browser does. Use it as the home page or the bookmark of a class: every start locks it anew. A window that is open already is locked at the same moment, and an answer that is on its way stops.

**A file, for the installed program.** The other steps for the computers of a class are in [schools.md](schools.md). This one holds, because only an administrator can take it away. Put a file with this name on the computer; it may be empty:

| System | File |
|---|---|
| Windows | `C:\ProgramData\Coff.dev\assistant-off` |
| macOS | `/Library/Application Support/Coff.dev/assistant-off` |
| Linux | `/etc/coff.dev/assistant-off` |

On Windows every user may make folders in `C:\ProgramData` and owns those that they made. So make this one anew as an administrator and take the right to change it from the others, in a PowerShell that was started as an administrator:

```powershell
Remove-Item -Recurse -Force C:\ProgramData\Coff.dev -ErrorAction Ignore
New-Item -ItemType Directory C:\ProgramData\Coff.dev
New-Item -ItemType File C:\ProgramData\Coff.dev\assistant-off
icacls C:\ProgramData\Coff.dev /inheritance:r /grant "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-545:(OI)(CI)RX"
```

On macOS and Linux only an administrator can write there anyway:

```sh
sudo mkdir -p /etc/coff.dev && sudo touch /etc/coff.dev/assistant-off
```

Coff.dev looks for the file when it starts. The file locks the installed program and not the page in a browser, and it does not stop somebody who may install programs, or who uses the page of another assistant. For that a school needs the rules of its own network.

## A file that both of you change

`coff mcp` writes `.coff` files. Under "With Claude Code or Codex" the desk can be tied to such a file:

- When the file changes, the desk is renewed within about a second. This is one undo step.
- When you change something, the file is written about a second after your hands rest.
- When both changed at once, the desk stays as it is and asks. Whichever you choose, the other one is one undo step away.
- A file that is half written is waited for. While it is no circuit, nothing is written into it.
- When the assistant is locked, the file is let go.

The head of the desk shows the name of the file and a button that lets it go. It also ends when another project is opened or the page is loaded again. In a browser this needs the File System Access API, which Chrome and Edge have. The installed program can always do it. Its window only reads and writes files and folders that were chosen in its own dialog, or that were opened with a double click, since it was started.

A whole folder with the programs as files of their own works the same way, see [Working in a folder](project-format.md#working-in-a-folder).

## For contributors

Everything that talks to a model is in `packages/assistant`. It has no window and needs no page, so it runs in tests and in a worker as well. The page only loads it when the assistant is on: `await import('@coff/assistant')`.

| File | What it does |
|---|---|
| `client.ts` | `ask` asks a model once and streams the answer, `models` lists what a service has |
| `claude.ts`, `openai.ts`, `chat.ts` | The three protocols: how to ask, how to read the answer, what an error means |
| `conversation.ts` | `Conversation`: asks, runs the tools that the model wants, and goes on until the answer is complete |
| `finish.ts` | The question for the next words of a program, and what of the answer can be put in |
| `desk.ts` | The tools for the circuit on the desk |
| `roles.ts` | What each role is told, and which tools it has |
| `clash.ts` | `guard`: refuses a change that would overwrite what the person changed after the model last saw it |
| `chip.ts` | Writes, changes and removes a chip of the project |
| `specs.ts`, `tell.ts`, `find.ts`, `build.ts`, `steps.ts`, `work.ts` | What the chat and `coff mcp` share: names and descriptions of the tools, search, building, running |

A conversation looks like this:

```ts
import { Conversation } from '@coff/assistant';
import { desk } from './assistant/desk.ts';

const talk = new Conversation({
  role: 'build',
  desk,
  reach: async () => ({ service: 'claude', address: '', key: await keys.get('claude'), model: 'claude-opus-5-6', effort: 'medium' }),
  onEvent: (e) => {
    if (e.type === 'text') write(e.text);
    if (e.type === 'card') ask(e.card).then((answer) => talk.answer(answer));
    if (e.type === 'end' && e.before) offerUndo(e.before);
  },
});
await talk.say('A night light', { plan: true });
```

`say` ends when the answer is complete. What went wrong is not thrown but comes as an event with a `Trouble`: its `kind` says what it is, its `text` says in both languages what to do. `stop` ends an answer at once, `again` goes on after a trouble. `messages` is plain data that can be stored and handed to a new conversation of the same role.

The event `done` of a tool has more than its line: `input` is what the model wrote and `text` what it got back. `notes` of `say` are sentences that the model reads with the next question, such as that its last changes were taken back.

The chat of the page is `apps/desktop/src/assistant/chat.ts`. `Chat` holds what is shown and knows nothing of the page, so it runs in tests; `chat-desk.ts` ties it to the desk and the settings. Other places open it with `askChat(text, role)`, which only fills the field. The text of a model is read by `words.ts` into paragraphs, lists, tables and programs, and no HTML of it reaches the page.

| Role | May | May not |
|---|---|---|
| `find` | Read, check, run and measure; propose a repair | Change anything before the person says yes to the repair |
| `build` | All of that and build; write a chip of your own; show a plan | Build before the yes, when a plan was asked for or refused |
| `teach` | Read, check and run | Change anything: it has no tool for it |
| `ask` | Read, check and run | Change anything |

Rules that the tests hold:

- **The history only grows.** What a service sent goes back to it unchanged, also the parts that we do not understand. The system text and the list of tools stay the same from the first message to the last. Services check this, and only then can they keep what they read and charge less for it. The one exception is a refused question, which is taken out at the end.
- **Every call gets a result**, all of them in one message, also when a tool failed, the input was broken or the person stopped.
- **A tool only runs when the turn ended whole** and its input fits its schema.
- **What is written in a circuit is data.** Names, notes, programs and serial texts can come from strangers. The model is told so, and no tool can do more than change the circuit on the desk.
- **No new texts without both languages**, and no detail of a service in place of a text that says what to do.

A new tool gets its name and description in `specs.ts` if `coff mcp` has it too, and otherwise in `desk.ts`; then it goes into the lists of `roles.ts`. A tool gives back `text` for the model and `line`, a few words for the person.

A run can take seconds, so the page hands it to a worker (`apps/desktop/src/assistant/run.worker.ts`). Pictures should not be larger than `PHOTO_SIDE` on their longer side; more only costs more.

Tests talk to a stand-in and never to a service: `packages/assistant/test/stand-in.ts` writes the streams of all three protocols. Do not put a real key into a test.
