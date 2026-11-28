import { pathToFileURL } from 'node:url';
import { supabaseAdmin } from './supabase.js';

export async function enqueueCompanyDirectory(client, { batchSize = 500, afterId = 0, onBatch } = {}) {
  if (!client) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before queuing directory companies.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000 || !/^\d{1,19}$/.test(afterId) ||
      BigInt(afterId) > 9223372036854775807n) throw new Error('Specify a batch size between 1 and 1000 and a valid company cursor.');
  const total = { scanned: 0, queued: 0, needs_review: 0, last_company_id: afterId };
  for (;;) {
    const { data, error } = await client.rpc('enqueue_company_directory', {
      p_after_id: total.last_company_id, p_batch_size: batchSize
    });
    if (error) throw new Error(error.code === 'PGRST202'
      ? 'Apply the company discovery bulk migration before queuing companies.'
      : `Could not enqueue companies after ID ${total.last_company_id}.`);
    if (!data || (!data.done && BigInt(data.last_company_id) <= BigInt(total.last_company_id))) {
      throw new Error('The company discovery batch did not advance its cursor.');
    }
    total.scanned += data.scanned;
    total.queued += data.queued;
    total.needs_review += data.needs_review;
    total.last_company_id = data.last_company_id;
    onBatch?.(data);
    if (data.done) return total;
  }
}

async function main(args) {
  const apply = args.includes('--apply');
  const allowed = args.every((argument) => /^--(?:apply|after=\d+|batch-size=\d+)$/.test(argument));
  if (!allowed) throw new Error('Usage: node server/enqueue-directory.js [--apply] [--after=0] [--batch-size=500]');
  if (!supabaseAdmin) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before using directory enrollment.');
  const afterId = args.find((argument) => argument.startsWith('--after='))?.split('=')[1] || 0;
  const batchSize = Number(args.find((argument) => argument.startsWith('--batch-size='))?.split('=')[1] || 500);
  if (apply) {
    const summary = await enqueueCompanyDirectory(supabaseAdmin, { batchSize, afterId });
    console.log(JSON.stringify(summary));
    return;
  }
  const { error, count } = await supabaseAdmin.from('companies').select('id', { count: 'exact', head: true }).gt('id', afterId);
  if (error) throw new Error('Could not count directory companies.');
  console.log(JSON.stringify({ dry_run: true, directory_companies: count, after_id: afterId }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
