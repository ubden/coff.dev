/**
 * Installs the program the way a person does, looks whether it works, and lets it update itself. The workflow
 * .github/workflows/packages.yml runs this on computers that are thrown away afterwards. Not for your own computer:
 * it installs and removes Coff.dev.
 *
 *   node tools/trial.ts build <folder> [target]    two versions, with a key that only lives there
 *   node tools/trial.ts run <folder>               installs the older one and brings it to the newer one
 *   node tools/trial.ts safari <folder>            looks at the drawings in Safari, which draws like the window on a Mac
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, platform } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const app = join(root, 'apps/desktop');
const CLI = '@tauri-apps/cli@2.13.1';
const PORT = 8099;
const [OLD, NEW] = ['0.0.1', '0.0.2'];
const os = platform() as 'win32' | 'darwin' | 'linux';

const [task, folder = '', target = ''] = process.argv.slice(2);
const out = resolve(folder);
const shots = join(out, 'shots');
mkdirSync(shots, { recursive: true });
const say = (words: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${words}`);
const sh = (program: string, words: string[], more: { cwd?: string; env?: NodeJS.ProcessEnv; stdio?: 'ignore' } = {}) => execFileSync(program, words, { stdio: 'inherit', ...more });
const read = (program: string, words: string[]) => execFileSync(program, words, { encoding: 'utf8' }).trim();
const powershell = (command: string) => read('powershell', ['-NoProfile', '-Command', command]);

function build(): void {
  const npx = (words: string[], env: NodeJS.ProcessEnv = {}) =>
    os === 'win32' ? sh('cmd', ['/c', 'npx', '--yes', CLI, ...words], { cwd: app, env: { ...process.env, ...env } }) : sh('npx', ['--yes', CLI, ...words], { cwd: app, env: { ...process.env, ...env } });
  const key = join(out, 'trial.key');
  npx(['signer', 'generate', '--ci', '-p', 'trial', '-w', key]);
  const config = join(out, 'trial.json');
  writeFileSync(config, JSON.stringify({ plugins: { updater: { pubkey: readFileSync(`${key}.pub`, 'utf8').trim(), dangerousInsecureTransportProtocol: true } } }));
  const manifest = join(app, 'package.json');
  const before = readFileSync(manifest, 'utf8');
  try {
    for (const version of [OLD, NEW]) {
      say(`builds ${version}`);
      writeFileSync(manifest, before.replace(/"version": "[^"]+"/, `"version": "${version}"`));
      // Only what the updater takes, the second time.
      const bundles = version === OLD ? [] : ['--bundles', { win32: 'nsis', darwin: 'app', linux: 'appimage' }[os]];
      npx(['build', '--config', config, ...(target ? ['--target', target] : []), ...bundles], { TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'trial', COFF_FEED: `http://127.0.0.1:${PORT}` });
      const made = join(app, 'src-tauri/target', target, 'release/bundle');
      mkdirSync(join(out, version), { recursive: true });
      for (const kind of readdirSync(made))
        for (const file of readdirSync(join(made, kind))) {
          const path = join(made, kind, file);
          // The archive for updates on a Mac has no version in its name.
          if (!statSync(path).isFile() || !(file.includes(version) || file.startsWith('Coff.dev.app.tar.gz'))) continue;
          copyFileSync(path, join(out, version, file));
          say(`  ${file}  ${(statSync(path).size / 1e6).toFixed(1)} MB`);
        }
    }
    copyFileSync(join(app, 'crates.json'), join(shots, 'crates.json'));
  } finally {
    writeFileSync(manifest, before);
  }
}

const made = (version: string, end: string): string => {
  const file = readdirSync(join(out, version)).find((f) => f.endsWith(end));
  if (!file) throw new Error(`no ${end} for ${version}`);
  return join(out, version, file);
};

/** The place the program asks for new versions. Tells what it was asked for. */
function feed(): string[] {
  const asked: string[] = [];
  const installer = made(NEW, { win32: '-setup.exe', darwin: '.app.tar.gz', linux: '.AppImage' }[os]);
  // A program for the other kind of Mac runs here too, and asks for its own kind.
  const systems = { win32: ['windows-x86_64'], darwin: ['darwin-aarch64', 'darwin-x86_64'], linux: ['linux-x86_64'] }[os];
  const place = { signature: readFileSync(`${installer}.sig`, 'utf8'), url: `http://127.0.0.1:${PORT}/${encodeURIComponent(basename(installer))}` };
  const news = JSON.stringify({
    version: NEW,
    notes: '## Türkçe\n\n- Deneme sürümü.\n\n## English\n\n- A version to try.',
    pub_date: new Date().toISOString(),
    platforms: Object.fromEntries(systems.map((s) => [s, place])),
  });
  createServer((q, a) => {
    const path = decodeURIComponent(q.url!.slice(1));
    asked.push(path);
    say(`the program asks for ${path}`);
    if (path === 'preview.json') a.writeHead(200, { 'content-type': 'application/json' }).end(news);
    else if (path === basename(installer)) createReadStream(installer).pipe(a.writeHead(200, { 'content-length': statSync(installer).size }));
    else a.writeHead(404).end();
  })
    .listen(PORT, '127.0.0.1')
    .unref();
  return asked;
}

/** An answer of the web view of Windows. */
interface Reply {
  id?: number;
  result?: { result?: { value: unknown }; data?: string; exceptionDetails?: { exception?: { description?: string } } };
}

/** The page inside of the window. */
interface Page {
  js(code: string): Promise<unknown>;
  shot(name: string): Promise<void>;
  close(): Promise<void>;
}

/** The web view of Windows can be watched like Chrome. */
async function edge(port: number): Promise<Page> {
  const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const socket = new WebSocket(pages.find((p) => p.type === 'page')!.webSocketDebuggerUrl);
  await new Promise((ok, no) => ((socket.onopen = ok), (socket.onerror = no)));
  let last = 0;
  const waiting = new Map<number, (reply: Reply) => void>();
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(String(data)) as Reply;
    if (m.id) waiting.get(m.id)?.(m);
  };
  const call = (method: string, params: object) => new Promise<Reply>((ok) => (waiting.set(++last, ok), socket.send(JSON.stringify({ id: last, method, params }))));
  return {
    async js(code) {
      const { result } = await call('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true });
      if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'the page failed');
      return result?.result?.value;
    },
    async shot(name) {
      const { result } = await call('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(shots, `${name}.png`), Buffer.from(result!.data!, 'base64'));
    },
    close: () => Promise.resolve(socket.close()),
  };
}

/** WebKit is driven by a program of its own. That one opens the window too. */
async function webkit(wanted: object, address?: string): Promise<Page> {
  const at = 'http://127.0.0.1:4444';
  const call = async (method: string, path: string, body?: object): Promise<any> => {
    const r = await fetch(at + path, { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
    const { value } = (await r.json()) as { value: any };
    if (!r.ok) throw new Error(`${path}: ${value?.message ?? r.status}`);
    return value;
  };
  const { sessionId } = await call('POST', '/session', { capabilities: { alwaysMatch: wanted } });
  const session = `/session/${sessionId}`;
  await call('POST', `${session}/timeouts`, { script: 60_000 });
  if (address) await call('POST', `${session}/url`, { url: address });
  return {
    js: (code) => call('POST', `${session}/execute/async`, { script: `const done=arguments[arguments.length-1];(async()=>{${code}})().then(done,(e)=>done('FAILED '+(e.stack??e)))`, args: [] }),
    async shot(name) {
      writeFileSync(join(shots, `${name}.png`), Buffer.from((await call('GET', `${session}/screenshot`)) as string, 'base64'));
    },
    close: () => call('DELETE', session).then(() => undefined, () => undefined),
  };
}

async function until<T>(what: string, seconds: number, f: () => T | Promise<T>): Promise<NonNullable<T>> {
  let trouble: unknown;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) {
    try {
      const got = await f();
      if (got) return got;
    } catch (e) {
      trouble = e;
    }
  }
  throw new Error(`${what}: nothing in ${seconds} s${trouble ? `, ${trouble}` : ''}`);
}

/** Looks at the program from the inside: the version, the licences, and a lesson that runs. */
async function look(page: Page, version: string): Promise<void> {
  await until('the first screen', 60, () => page.js(`return document.querySelectorAll('nav a').length > 3`));
  await page.js(`location.hash = '#/about'`);
  const about = (await until('the page about the program', 20, () => page.js(`const v = document.querySelector('.facts dd')?.innerText; return v && document.querySelector('.licences') && [v.trim(), document.querySelectorAll('.licences details').length, /serialport/.test(document.querySelector('.licences').innerText)]`))) as [string, number, boolean];
  say(`the program says it is ${about[0]} and names ${about[1]} packages`);
  if (about[0] !== version) throw new Error(`that is not ${version}`);
  if (about[1] < 100 || !about[2]) throw new Error('the Rust packages are missing');
  await page.shot(`${os}-${version}-about`);
  const ports = await page.js(`return JSON.stringify(await window.__TAURI__.core.invoke('serial_list'))`);
  say(`boards on USB: ${ports}`);
}

async function lesson(page: Page): Promise<void> {
  await page.js(`location.hash = '#/live/robot-hexapod'`);
  await until('the robot', 60, () => page.js(`return !!document.querySelector('canvas')`));
  await sleep(6000);
  await page.shot(`${os}-robot`);
  await page.js(`location.hash = '#/live/first-light'`);
  await sleep(4000);
  await page.shot(`${os}-circuit`);
}

/** A circuit in one file, and one in a folder with its program. Whoever double clicks one wants to see it. */
function circuits(): { lamp: string; blink: string; program: string } {
  const circuit = (name: string, more: object) => JSON.stringify({ format: 1, name, items: [{ uid: 'uno', item: 'arduino/uno-r3', at: [0, 0], rot: 0, ...more }], wires: [] });
  const [lamp, folder] = [join(out, 'lamp.coff'), join(out, 'Blink')];
  const [blink, program] = [join(folder, 'circuit.coff'), join(folder, 'Blink', 'Blink.ino')];
  mkdirSync(join(folder, 'Blink'), { recursive: true });
  writeFileSync(lamp, circuit('Lamp', { code: 'void setup() {}\nvoid loop() {}\n' }));
  writeFileSync(blink, circuit('Blink', { folder: 'Blink' }));
  writeFileSync(program, '// first\nvoid setup() {}\nvoid loop() {}\n');
  return { lamp, blink, program };
}
const tiedTo = (page: Page, name: string) => until(`${name} on the desk`, 60, () => page.js(`return document.querySelector('.follow-name b')?.innerText === '${name}'`));
const onDesk = (page: Page, words: string) => until(`"${words}" on the desk`, 30, () => page.js(`return Object.values(localStorage).some((v) => v.includes('${words}'))`));

/** What an editor writes into the program comes onto the desk. */
async function follows(page: Page, { program }: { program: string }): Promise<void> {
  await tiedTo(page, 'Blink/circuit.coff');
  await onDesk(page, '// first');
  writeFileSync(program, '// second\nvoid setup() {}\nvoid loop() {}\n');
  await onDesk(page, '// second');
  await page.shot(`${os}-folder`);
  say('a circuit in a folder is opened and followed');
}

/** A circuit that a school lays down stands on the first page, and opens as a copy. See docs/schools.md. */
async function ofClass(page: Page): Promise<void> {
  await page.js(`location.hash = '#/'`);
  await until('the circuits of the class', 30, () => page.js(`return document.querySelector('.class-circuits button')?.innerText.trim() === '1 Lamp'`));
  await page.shot(`${os}-class`);
  await page.js(`document.querySelector('.class-circuits button').click()`);
  await until('a circuit of the class on the desk', 30, () => page.js(`return Object.values(localStorage).some((v) => v.includes('"Lamp"'))`));
  say('a circuit of the class is opened');
}

/** Waits for the new version and presses the button. */
async function update(page: Page): Promise<void> {
  await page.js(`location.hash = '#/about'`);
  await until('the new version', 90, () => page.js(`return /${NEW.replaceAll('.', '\\.')}/.test(document.querySelector('.update-box')?.innerText ?? '') && !document.querySelector('.update-box progress') && !!document.querySelector('.update-box .button.main')`));
  await page.shot(`${os}-ready`);
  say(`update box: ${String(await page.js(`return document.querySelector('.update-box').innerText`)).replace(/\n+/g, ' | ')}`);
  // The answer never comes: the program closes.
  await Promise.race([page.js(`document.querySelector('.update-box .button.main').click()`), sleep(3000)]).catch(() => undefined);
}

async function windows(): Promise<void> {
  const home = join(process.env['LOCALAPPDATA']!, 'Coff.dev');
  const exe = join(home, 'coff.exe');
  const version = () => powershell(`(Get-Item '${exe}').VersionInfo.ProductVersion`);
  const running = () => powershell(`(Get-Process coff -ErrorAction SilentlyContinue | Measure-Object).Count`) !== '0';
  const start = async () => {
    spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
    return until('the window', 60, () => edge(9222));
  };
  // Everything runs as administrator here. The web view then ignores the variable WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS.
  powershell(`$place = 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'; New-Item $place -Force | Out-Null; Set-ItemProperty $place coff.exe '--remote-debugging-port=9222'`);
  const files = circuits();
  const place = 'C:\\ProgramData\\Coff.dev\\circuits';
  mkdirSync(place, { recursive: true });
  copyFileSync(files.lamp, join(place, '1 Lamp.coff'));
  say('installs');
  sh(made(OLD, '-setup.exe'), ['/S']);
  say(`installed ${version()}: ${readdirSync(home).join(', ')}`);
  say(powershell(`Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object DisplayName -like 'Coff*' | Select-Object PSChildName, DisplayName, DisplayVersion, Publisher | Format-List | Out-String`));
  let page = await start();
  await look(page, OLD);
  await lesson(page);
  await ofClass(page);
  // The same as a double click, while the program is open and when it is not.
  powershell(`Start-Process '${files.lamp}'`);
  await tiedTo(page, 'lamp.coff');
  say('a circuit that is opened comes into the window that is there');
  await page.close();
  powershell(`Stop-Process -Name coff -Force`);
  await sleep(2000);
  powershell(`Start-Process '${files.blink}'`);
  page = await until('the window', 60, () => edge(9222));
  await follows(page, files);
  await update(page);
  await until('the installed new version', 120, () => version().startsWith(NEW));
  say(`now it is ${version()}`);
  await until('the program again', 60, running);
  say('it opened itself again');
  await sleep(3000);
  powershell(`Stop-Process -Name coff -Force`);
  await sleep(2000);
  page = await start();
  await look(page, NEW);
  await page.close();
  powershell(`Stop-Process -Name coff -Force`);
  await sleep(2000);
  say('removes');
  sh(join(home, 'uninstall.exe'), ['/S']);
  await until('an empty place', 60, () => !existsSync(exe));
}

async function linux(): Promise<void> {
  const env = { ...process.env, APPIMAGE_EXTRACT_AND_RUN: '1', TAURI_AUTOMATION: 'true', TAURI_WEBVIEW_AUTOMATION: 'true' };
  const drivers: ChildProcess[] = [];
  const open = async (binary: string, ...args: string[]) => {
    drivers.pop()?.kill();
    await sleep(1000);
    drivers.push(spawn('WebKitWebDriver', ['--port=4444'], { env, stdio: 'inherit' }));
    return until('the window', 60, () => webkit({ 'webkitgtk:browserOptions': { binary, args } }));
  };
  try {
    const files = circuits();
    sh('sudo', ['install', '-D', '-m', '644', files.lamp, '/etc/coff.dev/circuits/1 Lamp.coff']);
    say('installs the package for Debian and Ubuntu');
    sh('sudo', ['apt-get', 'install', '-y', '-qq', made(OLD, '.deb')]);
    say(read('dpkg', ['-L', 'coff-dev']).split('\n').filter((f) => /bin|rules|mime|desktop$/.test(f)).join(', '));
    let page = await open('/usr/bin/coff');
    await look(page, OLD);
    await lesson(page);
    await ofClass(page);
    await page.close();
    say(`the system takes lamp.coff for ${read('sh', ['-c', `xdg-mime query filetype '${files.lamp}' 2>&1 || true`])}, and opens it with ${read('sh', ['-c', 'xdg-mime query default application/x-coff-circuit+json 2>&1 || true'])}`);
    page = await open('/usr/bin/coff', files.blink);
    await follows(page, files);
    if (process.env['DBUS_SESSION_BUS_ADDRESS']) {
      spawn('/usr/bin/coff', [files.lamp], { env, stdio: 'ignore' });
      await tiedTo(page, 'lamp.coff');
      say('a circuit that is opened comes into the window that is there');
    }
    await page.close();
    sh('sudo', ['apt-get', 'remove', '-y', '-qq', 'coff-dev']);
    say(`rpm: ${read('rpm', ['-qlp', made(OLD, '.rpm')]).split('\n').filter((f) => /bin|rules|mime/.test(f)).join(', ')}`);

    const image = join(homedir(), 'Coff.dev.AppImage');
    copyFileSync(made(OLD, '.AppImage'), image);
    sh('chmod', ['+x', image]);
    page = await open(image);
    await look(page, OLD);
    await update(page);
    const wanted = statSync(made(NEW, '.AppImage')).size;
    await until('the new file', 60, () => readFileSync(image).equals(readFileSync(made(NEW, '.AppImage'))));
    say(`the file is the new one (${wanted} bytes)`);
    await sleep(5000);
    say(`running: ${read('sh', ['-c', 'pgrep -af coff || true'])}`);
    read('sh', ['-c', 'pkill -x coff || true']);
    page = await open(image);
    await look(page, NEW);
    await page.close();
  } finally {
    for (const d of drivers) d.kill();
  }
}

async function mac(asked: string[]): Promise<void> {
  const place = '/Applications/Coff.dev.app';
  const disk = join(out, 'disk');
  const shot = (name: string) => sh('screencapture', ['-x', join(shots, `mac-${name}.png`)]);
  const version = () => read('defaults', ['read', `${place}/Contents/Info`, 'CFBundleShortVersionString']);
  sh('hdiutil', ['attach', '-quiet', '-nobrowse', '-mountpoint', disk, made(OLD, '.dmg')]);
  sh('cp', ['-R', join(disk, 'Coff.dev.app'), '/Applications/']);
  sh('hdiutil', ['detach', '-quiet', disk]);
  say(`installed ${version()}`);
  sh('codesign', ['--verify', '--deep', '--strict', '--verbose=2', place]);
  sh('open', [place]);
  await until('the program', 30, () => read('sh', ['-c', 'pgrep -x coff || true']));
  await sleep(5000);
  shot('start');
  // Nothing can look into a window on a Mac. That the program asks for new versions and brings them shows that its page works.
  await until('the new version', 90, () => asked.some((f) => f.endsWith('.tar.gz')));
  await sleep(3000);
  shot('ready');
  say(`still ${version()} until somebody presses the button`);
  const files = circuits();
  sh('open', [files.lamp]);
  await sleep(6000);
  shot('lamp');
  sh('pkill', ['-x', 'coff']);
  await sleep(2000);
  sh('open', [files.blink]);
  await until('the program', 30, () => read('sh', ['-c', 'pgrep -x coff || true']));
  await sleep(8000);
  shot('folder');
  sh('pkill', ['-x', 'coff']);
}

/**
 * Nothing can look into the window on a Mac, but Safari draws the same page with the same engine. The Macs with a
 * chip of Apple in the cloud cannot even paint a plain square, so this runs on one with a chip of Intel. That one has no
 * WebGL: the drawing has to do without, and the robots cannot be seen there.
 */
async function safari(): Promise<void> {
  const dist = join(app, 'dist');
  const kinds: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json', woff2: 'font/woff2', webp: 'image/webp', png: 'image/png' };
  createServer((q, a) => {
    const path = join(dist, new URL(q.url!, 'http://x').pathname.replace(/\/$/, '/index.html'));
    if (!path.startsWith(dist) || !existsSync(path)) return void a.writeHead(404).end();
    createReadStream(path).pipe(a.writeHead(200, { 'content-type': kinds[path.split('.').at(-1)!] ?? 'application/octet-stream' }));
  })
    .listen(PORT, '127.0.0.1')
    .unref();
  sh('sudo', ['safaridriver', '--enable']);
  const driver = spawn('safaridriver', ['--port=4444'], { stdio: 'inherit' });
  try {
    const page = await until('Safari', 60, () => webkit({ browserName: 'safari' }, `http://127.0.0.1:${PORT}/`));
    for (const [name, hash] of [['home', '#/'], ['circuit', '#/live/first-light'], ['robot', '#/live/robot-hexapod']] as const) {
      await page.js(`location.hash = '${hash}'`);
      await sleep(8000);
      const picture = join(shots, `safari-${name}.png`);
      sh('screencapture', ['-x', picture]);
      const [box, state] = (await page.js(WHERE)) as [number[] | null, string];
      const count = box ? colours(picture, box) : 0;
      say(`${name}: ${count} colours in the drawing, ${state}`);
      if (name !== 'robot' && count < 1000) throw new Error('That drawing is empty.');
    }
    await page.close();
  } finally {
    driver.kill();
  }
}

/** Where the drawing is on the screen, and how it is painted. */
const WHERE = `
  const c = document.querySelector('.drawing canvas');
  if (!c) return [null, 'no drawing'];
  const { left, top, width, height } = c.getBoundingClientRect();
  const gl = c.getContext('webgl2');
  return [[screenX + left, screenY + outerHeight - innerHeight + top, width, Math.min(height, innerHeight - top - 90)], gl ? 'WebGL, lost: ' + gl.isContextLost() : 'without the graphics card'];`;

/** A board has thousands of colours, an empty drawing only those of the ground behind it. */
function colours(picture: string, box: readonly number[]): number {
  const plain = `${picture}.bmp`;
  sh('sips', ['-s', 'format', 'bmp', picture, '--out', plain], { stdio: 'ignore' });
  const data = readFileSync(plain);
  rmSync(plain);
  const [start, wide, tall, bytes] = [data.readUInt32LE(10), data.readInt32LE(18), data.readInt32LE(22), data.readUInt16LE(28) / 8];
  const line = Math.ceil((wide * bytes) / 4) * 4;
  const [left, top, w, h] = box.map(Math.round) as [number, number, number, number];
  const seen = new Set<number>();
  // The lowest line comes first.
  for (let y = top; y < top + h; y++) for (let x = left; x < left + w; x++) seen.add(data.readUIntLE(start + (tall > 0 ? tall - 1 - y : y) * line + x * bytes, 3));
  return seen.size;
}

if (task === 'build') build();
else if (task === 'safari') {
  if (!process.env['CI']) throw new Error('This changes the settings of Safari. It is only for computers that are thrown away.');
  await safari();
  say('Everything worked.');
  process.exit(0);
}
else if (task === 'run') {
  if (!process.env['CI']) throw new Error('This installs and removes Coff.dev. It is only for computers that are thrown away.');
  const asked = feed();
  await { win32: windows, linux, darwin: () => mac(asked) }[os]();
  say('Everything worked.');
  process.exit(0);
} else {
  console.error('build or run');
  process.exitCode = 2;
}
