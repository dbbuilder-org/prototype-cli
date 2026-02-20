import { execa } from 'execa';
import pc from 'picocolors';

/**
 * Format seconds into a human-readable "Xm Ys" string.
 */
function formatElapsed(totalSecs) {
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

/**
 * Build a clean env object with all Claude-related vars stripped.
 */
function cleanEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('CLAUDE') || key === 'CLAUDECODE') {
      delete env[key];
    }
  }
  return env;
}

/**
 * Run a Claude CLI subprocess, streaming output with an elapsed timer.
 */
async function spawnClaude(args, projectDir, label) {
  const startTime = Date.now();
  let hasOutput = false;
  let outputTimeout = null;

  let timer = setInterval(() => {
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    process.stdout.write(`\r${pc.dim(`  ⏳ ${label}... ${formatElapsed(elapsed)}`)}\x1b[K`);
  }, 1000);

  const subprocess = execa(args[0], args.slice(1), {
    cwd: projectDir,
    env: cleanEnv(),
    timeout: 15 * 60 * 1000,
    reject: false,
    buffer: false,
  });

  subprocess.stdout?.on('data', (chunk) => {
    if (!hasOutput) {
      hasOutput = true;
      process.stdout.write('\r\x1b[K');
    }
    if (timer) { clearInterval(timer); timer = null; }
    if (outputTimeout) clearTimeout(outputTimeout);
    process.stdout.write(chunk);
    outputTimeout = setTimeout(() => {
      timer = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        process.stdout.write(`\r${pc.dim(`  ⏳ ${label}... ${formatElapsed(elapsed)}`)}\x1b[K`);
      }, 1000);
    }, 3000);
  });

  subprocess.stderr?.on('data', (chunk) => {
    process.stderr.write(chunk);
  });

  const result = await subprocess;
  if (timer) clearInterval(timer);
  if (outputTimeout) clearTimeout(outputTimeout);

  const elapsed = Math.floor((Date.now() - startTime) / 1000);
  const ts = formatElapsed(elapsed);

  if (result.exitCode !== 0) {
    process.stdout.write('\r\x1b[K');
    console.log(pc.red(`\n  Claude Code failed after ${ts} (exit code ${result.exitCode})`));
    if (result.stderr) {
      console.log(pc.dim(result.stderr.slice(-500)));
    }
    throw new Error(`Claude Code exited with code ${result.exitCode}`);
  }

  process.stdout.write('\r\x1b[K');
  console.log(pc.green(`\n  ✓ Claude Code ${label.toLowerCase()} complete in ${ts}`));
}

/**
 * Run Claude Code headlessly with a fresh prompt.
 */
export async function runClaude(prompt, projectDir, config) {
  const cliPath = config.claude?.cliPath || 'claude';
  await spawnClaude(
    [cliPath, '-p', prompt, '--dangerously-skip-permissions'],
    projectDir,
    'Claude build running'
  );
}

/**
 * Resume an interrupted Claude Code session (--continue) with a nudge prompt.
 */
export async function resumeClaude(projectDir, config) {
  const cliPath = config.claude?.cliPath || 'claude';
  const resumePrompt =
    'Continue where you left off. Complete the build and ensure `npm run build` passes with zero errors.';
  await spawnClaude(
    [cliPath, '-p', resumePrompt, '--continue', '--dangerously-skip-permissions'],
    projectDir,
    'Claude resume running'
  );
}
