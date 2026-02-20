import { mkdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import pc from 'picocolors';
import { input } from '@inquirer/prompts';

import { loadConfig, saveConfig, getConfigPath, updateCredentialsMd } from './config.js';
import { collectInputs } from './prompts.js';
import { buildPrompt } from './template.js';
import { runClaude, resumeClaude } from './claude.js';
import { deployToVercel } from './vercel.js';
import { lookupZoneId, upsertCname } from './cloudflare.js';

// Pipeline steps definition
const STEPS_FULL = [
  { label: 'Collect inputs', key: 'inputs' },
  { label: 'Create project directory', key: 'mkdir' },
  { label: 'Build with Claude Code', key: 'build' },
  { label: 'Configure Cloudflare', key: 'cloudflare-config' },
  { label: 'Deploy to Vercel', key: 'deploy' },
  { label: 'Configure DNS', key: 'dns' },
];

function getSteps(flags) {
  return STEPS_FULL.filter((s) => {
    if (flags['skip-build'] && (s.key === 'mkdir' || s.key === 'build')) return false;
    if (flags['skip-deploy'] && ['cloudflare-config', 'deploy', 'dns'].includes(s.key)) return false;
    return true;
  });
}

function printHelp() {
  console.log(`
${pc.bold('prototypeit')} — scaffold, build, deploy, and DNS-configure a client prototype

${pc.bold('Usage:')}
  prototypeit [options]

${pc.bold('Options:')}
  --name <name>          Project name (spaces/special chars auto-sanitized)
  --url <url>            Target URL (default: <name>.servicevision.io)
  --description <text>   Project description
  --framework <fw>       "nextjs" or "vite-react" (default: interactive)
  --resume [name]        Resume an interrupted build (uses --name if not given)
  --skip-deploy          Build only, skip Vercel + Cloudflare
  --skip-build           Deploy existing project, skip Claude build
  --config               Open config file path
  --help                 Show this help
`);
}

function parseFlags(argv) {
  // --resume can be bare (boolean) or --resume <name> (string).
  // Detect which form was used and normalize before parseArgs.
  let resumeBare = false;
  const resumeIdx = argv.indexOf('--resume');
  if (resumeIdx !== -1) {
    const next = argv[resumeIdx + 1];
    // If --resume is last arg, or next arg is another flag, treat as bare
    if (next === undefined || next.startsWith('--')) {
      resumeBare = true;
      argv = argv.filter((_, i) => i !== resumeIdx);
    }
  }

  const { values } = parseArgs({
    args: argv,
    options: {
      name: { type: 'string' },
      url: { type: 'string' },
      description: { type: 'string' },
      framework: { type: 'string' },
      resume: { type: 'string' },
      'skip-deploy': { type: 'boolean', default: false },
      'skip-build': { type: 'boolean', default: false },
      config: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
    strict: false,
  });

  // Mark bare --resume as true (no name provided)
  if (resumeBare) {
    values.resume = true;
  }

  return values;
}

/**
 * Ensure Cloudflare credentials are configured. Prompts on first run.
 */
async function ensureCloudflare(config) {
  if (!config.cloudflare.apiToken) {
    console.log(pc.yellow('\n  Cloudflare API token not configured.'));
    console.log(pc.dim('  Create a token at: https://dash.cloudflare.com/profile/api-tokens'));
    console.log(pc.dim('  Required permissions: Zone:DNS:Edit\n'));

    const token = await input({
      message: 'Cloudflare API Token:',
      validate: (v) => v.length > 10 || 'Token looks too short',
    });
    config.cloudflare.apiToken = token;

    updateCredentialsMd(token);
  }

  if (!config.cloudflare.zoneId) {
    console.log(pc.dim(`  Looking up zone ID for ${config.defaultDomain}...`));
    const zoneId = await lookupZoneId(config.defaultDomain, config.cloudflare.apiToken);
    config.cloudflare.zoneId = zoneId;
    console.log(pc.green(`  Zone ID: ${zoneId}`));
  }

  saveConfig(config);
  return config;
}

function printStep(stepNum, total, label, status = 'start') {
  const prefix = pc.dim(`[${stepNum}/${total}]`);
  if (status === 'start') {
    console.log(`\n${prefix} ${pc.bold(label)}...`);
  } else if (status === 'done') {
    console.log(`${prefix} ${pc.green('✓')} ${label}`);
  } else if (status === 'skip') {
    console.log(`${prefix} ${pc.dim('○')} ${pc.dim(label + ' (skipped)')}`);
  }
}

export async function run(argv) {
  const flags = parseFlags(argv);

  if (flags.help) {
    printHelp();
    process.exit(0);
  }

  if (flags.config) {
    console.log(getConfigPath());
    process.exit(0);
  }

  const config = loadConfig();

  // --- Resume mode ---
  // Supports: --resume <name>, --name <name> --resume, or bare --resume (prompts)
  if (flags.resume !== undefined) {
    const { sanitizeName } = await import('./prompts.js');

    // Resolve name: --resume <name> takes priority, then --name, then prompt
    const rawName = (typeof flags.resume === 'string' && flags.resume) || flags.name;
    let name;
    if (rawName) {
      name = sanitizeName(rawName);
    } else {
      // List available projects and prompt
      const basePath = config.basePath.replace(/^~/, homedir());
      const { readdirSync } = await import('node:fs');
      let projects = [];
      try {
        projects = readdirSync(basePath, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
          .sort();
      } catch {}

      if (projects.length === 0) {
        console.log(pc.red(`\n  No projects found in ${basePath}`));
        process.exit(1);
      }

      const { select } = await import('@inquirer/prompts');
      name = await select({
        message: 'Which project to resume?',
        choices: projects.map((p) => ({ name: p, value: p })),
      });
    }

    const basePath = config.basePath.replace(/^~/, homedir());
    const projectDir = resolve(join(basePath, name));

    if (!existsSync(projectDir)) {
      console.log(pc.red(`\n  Project not found: ${projectDir}`));
      process.exit(1);
    }

    const url = flags.url || `${name}.${config.defaultDomain}`;
    const skipDeploy = flags['skip-deploy'];
    const resumeSteps = skipDeploy ? 1 : 4;
    let step = 0;

    console.log(pc.bold(pc.cyan('\n  prototypeit')) + pc.dim(` — resuming ${pc.cyan(name)}\n`));

    step++;
    printStep(step, resumeSteps, `Resume Claude Code build in ${pc.dim(projectDir)}`);
    await resumeClaude(projectDir, config);
    printStep(step, resumeSteps, 'Resume Claude Code build', 'done');

    if (!skipDeploy) {
      step++;
      printStep(step, resumeSteps, 'Configure Cloudflare credentials');
      await ensureCloudflare(config);
      printStep(step, resumeSteps, 'Configure Cloudflare credentials', 'done');

      step++;
      printStep(step, resumeSteps, 'Deploy to Vercel');
      const deployUrl = await deployToVercel(projectDir, url, config);
      printStep(step, resumeSteps, 'Deploy to Vercel', 'done');

      step++;
      printStep(step, resumeSteps, 'Configure DNS');
      const subdomain = url.replace(`.${config.defaultDomain}`, '');
      if (subdomain !== url) {
        await upsertCname(subdomain, config.defaultDomain, config.cloudflare.zoneId, config.cloudflare.apiToken);
        printStep(step, resumeSteps, 'Configure DNS', 'done');
      } else {
        printStep(step, resumeSteps, 'Configure DNS', 'skip');
      }

      console.log('\n' + pc.bold(pc.green('  All done!')) + '\n');
      console.log(`  ${pc.bold('Project:')}   ${name}`);
      console.log(`  ${pc.bold('Directory:')} ${projectDir}`);
      console.log(`  ${pc.bold('Live URL:')}  ${pc.cyan(`https://${url}`)}`);
      console.log();
    } else {
      console.log('\n' + pc.bold(pc.green('  Resume complete!')) + '\n');
      console.log(`  ${pc.bold('Project:')}   ${name}`);
      console.log(`  ${pc.bold('Directory:')} ${projectDir}`);
      console.log();
    }

    return;
  }

  const steps = getSteps(flags);
  const total = steps.length;
  let stepNum = 0;

  console.log(pc.bold(pc.cyan('\n  prototypeit')) + pc.dim(` — ${total} steps\n`));

  // --- Step: Collect inputs ---
  stepNum++;
  printStep(stepNum, total, 'Collect inputs');
  const inputs = await collectInputs(flags, config.defaultDomain);
  const { name, url, description, framework } = inputs;
  printStep(stepNum, total, `Collect inputs — ${pc.cyan(name)} (${framework})`,'done');

  // Resolve base path (expand ~)
  const basePath = config.basePath.replace(/^~/, homedir());
  const projectDir = resolve(join(basePath, name));

  // --- Step: Create directory ---
  if (!flags['skip-build']) {
    stepNum++;
    printStep(stepNum, total, 'Create project directory');

    if (existsSync(projectDir)) {
      console.log(pc.yellow(`  Directory already exists: ${projectDir}`));
      const proceed = await input({
        message: 'Continue anyway? (y/N):',
        default: 'N',
      });
      if (proceed.toLowerCase() !== 'y') {
        console.log('Aborted.');
        process.exit(1);
      }
    } else {
      mkdirSync(projectDir, { recursive: true });
    }
    printStep(stepNum, total, `Create project directory — ${pc.dim(projectDir)}`, 'done');

    // --- Step: Build with Claude ---
    stepNum++;
    printStep(stepNum, total, 'Build with Claude Code');
    const prompt = buildPrompt({ name, description, framework });
    await runClaude(prompt, projectDir, config);
    printStep(stepNum, total, 'Build with Claude Code', 'done');
  }

  // --- Deploy ---
  if (!flags['skip-deploy']) {
    // Step: Configure Cloudflare
    stepNum++;
    printStep(stepNum, total, 'Configure Cloudflare credentials');
    await ensureCloudflare(config);
    printStep(stepNum, total, 'Configure Cloudflare credentials', 'done');

    // Step: Deploy to Vercel
    stepNum++;
    printStep(stepNum, total, 'Deploy to Vercel');
    const deployUrl = await deployToVercel(projectDir, url, config);
    printStep(stepNum, total, 'Deploy to Vercel', 'done');

    // Step: Configure DNS
    stepNum++;
    printStep(stepNum, total, 'Configure DNS');
    const subdomain = url.replace(`.${config.defaultDomain}`, '');
    if (subdomain !== url) {
      await upsertCname(subdomain, config.defaultDomain, config.cloudflare.zoneId, config.cloudflare.apiToken);
      printStep(stepNum, total, 'Configure DNS', 'done');
    } else {
      console.log(pc.yellow(`  Skipping — "${url}" is not a subdomain of ${config.defaultDomain}`));
      printStep(stepNum, total, 'Configure DNS', 'skip');
    }

    // --- Summary ---
    console.log('\n' + pc.bold(pc.green('  All done!')) + '\n');
    console.log(`  ${pc.bold('Project:')}   ${name}`);
    console.log(`  ${pc.bold('Directory:')} ${projectDir}`);
    console.log(`  ${pc.bold('Vercel:')}    ${deployUrl || 'N/A'}`);
    console.log(`  ${pc.bold('Live URL:')}  ${pc.cyan(`https://${url}`)}`);
    console.log();
  } else {
    console.log('\n' + pc.bold(pc.green('  Build complete!')) + '\n');
    console.log(`  ${pc.bold('Project:')}   ${name}`);
    console.log(`  ${pc.bold('Directory:')} ${projectDir}`);
    console.log(pc.dim('\n  Run again without --skip-deploy to deploy.\n'));
  }
}
