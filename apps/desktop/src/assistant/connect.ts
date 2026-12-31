/** The two families of shells that people have on their computers. */
export type Shell = 'powershell' | 'sh';
/** Programs that speak MCP and work with a subscription of the person. */
export type Program = 'claude' | 'codex';

export const SHELLS: readonly { id: Shell; name: string }[] = [
  { id: 'powershell', name: 'Windows (PowerShell)' },
  { id: 'sh', name: 'macOS, Linux' },
];
export const CONNECTED: readonly { id: Program; name: string; site: string }[] = [
  { id: 'claude', name: 'Claude Code', site: 'https://code.claude.com/docs/en/setup' },
  { id: 'codex', name: 'Codex', site: 'https://developers.openai.com/codex/cli' },
];

/** The shell of the system that this page runs on. */
export const shellHere = (agent = navigator.userAgent): Shell => (/windows/i.test(agent) ? 'powershell' : 'sh');

export const CLONE = 'git clone --depth 1 https://github.com/ubden/coff.dev';

/**
 * Tells one of the programs how to start our server. Typed in the folder of the circuits, where the copy of Coff.dev lies too.
 * The server gets this folder by its full path, because the program may start it from somewhere else.
 * PowerShell keeps a bare -- for itself when the program was installed as a script.
 */
export const addCommand = (program: Program, shell: Shell): string => {
  const [slash, dashes] = shell === 'powershell' ? ['\\', "'--'"] : ['/', '--'];
  return `${program} mcp add coff ${dashes} node "${['$PWD', 'coff.dev', 'packages', 'cli', 'coff.mjs'].join(slash)}" mcp "$PWD"`;
};

export type System = 'windows' | 'mac' | 'linux';
export const systemHere = (agent = navigator.userAgent): System => (/windows/i.test(agent) ? 'windows' : /mac os|macintosh/i.test(agent) ? 'mac' : 'linux');

/** What lets a page from `origin` talk to Ollama. It has to be started again afterwards. */
export const allowOllama = (system: System, origin: string): string =>
  system === 'windows'
    ? `setx OLLAMA_ORIGINS "${origin}"`
    : system === 'mac'
      ? `launchctl setenv OLLAMA_ORIGINS "${origin}"`
      : `sudo mkdir -p /etc/systemd/system/ollama.service.d\nprintf '[Service]\\nEnvironment="OLLAMA_ORIGINS=${origin}"\\n' | sudo tee /etc/systemd/system/ollama.service.d/coff.conf\nsudo systemctl daemon-reload\nsudo systemctl restart ollama`;

/** What lets pages talk to LM Studio, for people who like the terminal more than its settings. */
export const ALLOW_LM_STUDIO = 'lms server start --cors';
