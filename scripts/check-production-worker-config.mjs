import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

/** Validate the top-level configuration used by the production deployment. */
export function productionConfigErrors(config) {
  const errors = [];
  if (config.name !== 'raymond-gray-vmms-web') errors.push('Unexpected Worker name');
  if (config.main !== 'src/worker.ts') errors.push('Unexpected Worker entry point');
  if (config.workers_dev !== false) errors.push('Production workers.dev must be disabled');
  if (config.preview_urls !== false) errors.push('Production version URLs must be disabled');
  if (config.vars?.VMMS_DEPLOYMENT_STAGE !== 'production') errors.push('Production stage is required');
  if (config.vars?.VMMS_API_ORIGIN !== 'https://api.raymond-gray.org') errors.push('Unexpected API origin');
  if (!config.services?.some(s => s.binding === 'VMMS_API' && s.service === 'raymond-gray-vmms-api')) {
    errors.push('Private VMMS API service binding is required');
  }
  const first = config.assets?.run_worker_first;
  if (!Array.isArray(first) || !first.includes('/api') || !first.includes('/api/*')) {
    errors.push('API routes must run through the Worker');
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = JSON.parse(await readFile(new URL('../apps/web/wrangler.production.jsonc', import.meta.url), 'utf8'));
  const errors = productionConfigErrors(config);
  if (errors.length) {
    process.stderr.write(errors.join('\n') + '\n');
    process.exitCode = 1;
  } else {
    process.stdout.write('Production Worker configuration checks passed.\n');
  }
}
