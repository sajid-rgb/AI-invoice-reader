import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './src/config/env.ts';
import { analyzeInvoiceBatch } from './src/modules/invoice/invoice.service.ts';
import { mimeTypeFromFilename } from './src/shared/middleware/upload.ts';

async function main() {
  const args = process.argv.slice(2);
  const autoPost = args.includes('--auto-post');
  const dirArg = args.find((a) => !a.startsWith('--')) || 'invoices';
  const targetDir = path.resolve(env.rootDir, dirArg);

  const apiKey = env.extraction.getApiKey();
  if (!apiKey) {
    console.error('Error: GEMINI_API_KEY is not set in .env or environment.');
    process.exit(1);
  }

  const entries = await fs.readdir(targetDir, { withFileTypes: true });
  const invoiceEntries = entries
    .filter((e) => e.isFile() && mimeTypeFromFilename(e.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  if (invoiceEntries.length === 0) {
    console.error(`No supported invoice files found in ${targetDir}`);
    process.exit(1);
  }

  console.log(`Loading ${invoiceEntries.length} invoice(s) from ${targetDir} (autoPost=${autoPost})...`);
  const files: Express.Multer.File[] = await Promise.all(
    invoiceEntries.map(async (entry) => {
      const buffer = await fs.readFile(path.join(targetDir, entry.name));
      return {
        fieldname: 'invoices',
        originalname: entry.name,
        encoding: '7bit',
        mimetype: mimeTypeFromFilename(entry.name) || 'application/octet-stream',
        size: buffer.length,
        buffer,
      } as Express.Multer.File;
    })
  );

  const batch = await analyzeInvoiceBatch({ files, apiKey, autoPost, concurrency: 2 });

  console.log('\n=== Batch Summary ===');
  console.log(
    `Total: ${batch.total} | Succeeded: ${batch.succeeded} | Failed: ${batch.failed} | Posted: ${batch.posted} | Ready: ${batch.ready} | Needs Review: ${batch.needsReview}\n`
  );

  for (const item of batch.results) {
    if (!item.ok || !item.analysis) {
      console.log(`- ${item.fileName}: ERROR -> ${item.error}`);
      continue;
    }
    const { extracted, verification } = item.analysis;
    const p = verification.suggestedPayload;
    const notes = verification.reviewReasons.join('; ');
    console.log(
      `- ${item.fileName} | ${item.status.toUpperCase()} | conf=${verification.confidence.score}% | partner=${p.partner_code || 'UNMATCHED'} (${extracted.vendor.originalName || extracted.vendor.name || '?'}) | inv=${p.invoice_number || '?'} | issue=${p.issue_date || '?'} | due=${p.due_date || '?'} | sub=${p.subtotal} tax=${p.tax_amount} total=${p.total_amount}${item.postedRecord ? ` | id=${item.postedRecord.accounting_id}` : ''}${notes ? ` | notes: ${notes}` : ''}`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
