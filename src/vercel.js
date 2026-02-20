import { execa } from 'execa';
import ora from 'ora';
import pc from 'picocolors';

/**
 * Deploy project to Vercel and add a custom domain alias.
 * Returns the production URL.
 */
export async function deployToVercel(projectDir, url, config) {
  const vercelCli = config.vercel?.cliPath || 'vercel';

  // 1. Link project
  const linkSpinner = ora('Linking Vercel project...').start();
  try {
    await execa(vercelCli, ['link', '--yes'], { cwd: projectDir });
    linkSpinner.succeed('Vercel project linked.');
  } catch (err) {
    linkSpinner.fail('Vercel link failed.');
    throw err;
  }

  // 2. Production deploy
  const deploySpinner = ora('Deploying to Vercel (production)...').start();
  let deployUrl;
  try {
    const result = await execa(vercelCli, ['deploy', '--prod', '--yes'], {
      cwd: projectDir,
    });
    deployUrl = result.stdout.trim();
    deploySpinner.succeed(`Deployed: ${pc.cyan(deployUrl)}`);
  } catch (err) {
    deploySpinner.fail('Vercel deploy failed.');
    throw err;
  }

  // 3. Add custom domain
  const domainSpinner = ora(`Adding domain ${pc.cyan(url)}...`).start();
  try {
    await execa(vercelCli, ['domains', 'add', url], { cwd: projectDir });
    domainSpinner.succeed(`Domain ${pc.cyan(url)} added.`);
  } catch (err) {
    // Domain may already be added — treat as non-fatal
    if (err.stderr?.includes('already') || err.stdout?.includes('already')) {
      domainSpinner.warn(`Domain ${url} already configured.`);
    } else {
      domainSpinner.fail(`Domain add failed: ${err.message}`);
      // Non-fatal — deployment still succeeded
    }
  }

  return deployUrl;
}
