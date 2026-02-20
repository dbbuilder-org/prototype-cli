import { input, select, editor } from '@inquirer/prompts';
import pc from 'picocolors';

/**
 * Sanitize a project name: lowercase, replace spaces/underscores with hyphens,
 * strip anything that isn't a-z, 0-9, or hyphen, collapse multiple hyphens,
 * trim leading/trailing hyphens.
 */
export function sanitizeName(raw) {
  return raw
    .replace(/([a-z])([A-Z])/g, '$1-$2')  // camelCase -> camel-case
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2') // ABCDef -> ABC-Def
    .toLowerCase()
    .replace(/[\s_]+/g, '-')        // spaces & underscores -> hyphens
    .replace(/[^a-z0-9-]/g, '')     // strip special characters
    .replace(/-{2,}/g, '-')         // collapse multiple hyphens
    .replace(/^-+|-+$/g, '');       // trim leading/trailing hyphens
}

/**
 * Collect project inputs interactively, merging with any CLI flags already provided.
 */
export async function collectInputs(flags, defaultDomain) {
  let name;

  if (flags.name) {
    const sanitized = sanitizeName(flags.name);
    if (sanitized !== flags.name) {
      console.log(pc.yellow(`  Name sanitized: "${flags.name}" -> "${sanitized}"`));
    }
    name = sanitized;
  } else {
    const raw = await input({
      message: 'Project name:',
      validate: (v) => v.trim().length > 0 || 'Name cannot be empty',
    });
    const sanitized = sanitizeName(raw);
    if (sanitized !== raw) {
      console.log(pc.yellow(`  Name sanitized: "${raw}" -> "${sanitized}"`));
    }
    if (!sanitized) {
      throw new Error('Name is empty after sanitization — use letters, numbers, or hyphens');
    }
    name = sanitized;
  }

  const url =
    flags.url ||
    (await input({
      message: 'Target URL:',
      default: `${name}.${defaultDomain}`,
    }));

  const description =
    flags.description ||
    (await editor({
      message: 'Project description (opens $EDITOR):',
      waitForUseInput: false,
    }));

  const framework =
    flags.framework ||
    (await select({
      message: 'Framework:',
      choices: [
        { name: 'Next.js 16 (App Router)', value: 'nextjs' },
        { name: 'Vite + React', value: 'vite-react' },
      ],
    }));

  return { name, url, description: description.trim(), framework };
}
