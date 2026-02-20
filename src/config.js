import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const CONFIG_DIR = join(homedir(), '.config', 'prototypeit');
const CONFIG_PATH = join(CONFIG_DIR, 'config.json');

const DEFAULTS = {
  basePath: join(homedir(), 'dev2', 'clients', 'prototypes'),
  defaultDomain: 'servicevision.io',
  cloudflare: {
    apiToken: '',
    zoneId: '',
  },
  claude: {
    cliPath: 'claude',
  },
  vercel: {
    cliPath: 'vercel',
  },
};

export function loadConfig() {
  if (!existsSync(CONFIG_PATH)) {
    return { ...DEFAULTS };
  }
  try {
    const raw = readFileSync(CONFIG_PATH, 'utf8');
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveConfig(config) {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n');
}

export function getConfigPath() {
  return CONFIG_PATH;
}

/**
 * Update ~/.config/claude/credentials.md with Cloudflare token info
 */
export function updateCredentialsMd(apiToken) {
  const credPath = join(homedir(), '.config', 'claude', 'credentials.md');
  if (!existsSync(credPath)) return;

  let content = readFileSync(credPath, 'utf8');
  const section = `## Cloudflare (ServiceVision)

- **API Token:** \`${apiToken}\`
- **Domain:** servicevision.io
- **Managed by:** prototypeit CLI`;

  if (content.includes('## Cloudflare (ServiceVision)')) {
    content = content.replace(
      /## Cloudflare \(ServiceVision\)[\s\S]*?(?=\n## |\n*$)/,
      section
    );
  } else {
    content = content.trimEnd() + '\n\n' + section + '\n';
  }
  writeFileSync(credPath, content);
}
