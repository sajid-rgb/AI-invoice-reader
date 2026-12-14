import { GoogleGenAI, type Interactions } from '@google/genai';
import { env } from '../../config/env.ts';
import { extractReadableErrorMessage, isTransientError } from '../../shared/errors.ts';
import {
  DOCUMENT_MIME_TYPES,
  normalizeMimeType,
} from '../../shared/middleware/upload.ts';
import type {
  AccountingRegisteredRecord,
  InvoiceExtraction,
  InvoiceVerificationSummary,
} from '../../shared/types.ts';
import { getAccountingStatus, postAccountingInvoice } from '../accounting/accounting.service.ts';
import { invoiceSchema } from './invoice.schema.ts';
import {
  reportGeminiOverload,
  reportGeminiSuccess,
  withGeminiSlot,
} from './gemini.gate.ts';
import { checkDuplicateRisk, verifyAndPrepareInvoice } from './invoice.verify.ts';

export interface AnalyzeInvoiceParams {
  file: Express.Multer.File;
  apiKey: string;
  requestedModel?: string;
  allowFallback?: boolean;
  customInstructions?: string;
}

export interface AnalyzeInvoiceResult {
  model: string;
  requestedModel: string;
  usedFallback: boolean;
  durationMs: number;
  fileName: string;
  mimeType: string;
  extracted: InvoiceExtraction;
  verification: InvoiceVerificationSummary;
  rawJson: string;
}

function thinkingLevelForModel(model: string): 'minimal' | 'low' {
  return model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low';
}

/** The requested model first, then the fallback chain (different models have separate capacity). */
function modelChain(requestedModel: string, allowFallback: boolean): string[] {
  if (!allowFallback) return [requestedModel];
  return [requestedModel, ...env.extraction.fallbackChain.filter((m) => m !== requestedModel)];
}

function buildInvoiceInput(file: Express.Multer.File, customInstructions: string): Interactions.Content[] {
  const mimeType = normalizeMimeType(file.mimetype);
  const promptLines = [
    'This is a Japanese supplier invoice (請求書) addressed to Sample Trading Co., Ltd. Extract all visible fields strictly according to the JSON schema.',
    'Use null for any field that is absent or unreadable — never invent or guess missing numbers or identifiers.',
    'Convert full-width digits (０-９) to normal numbers and drop ¥, 円 and commas. Treat the minus prefixes △ or ▲ (e.g., △30,000) as negative numbers (-30000).',
    'Read subtotal (小計), taxAmount (消費税; sum the 8% and 10% tax lines when they are printed separately) and totalAmount (合計 / 御請求金額) exactly as printed. Do not change them to make the arithmetic agree.',
    'currency is always "JPY".',
    'Format dates as YYYY-MM-DD (convert Japanese era dates, e.g. 令和8年1月7日 -> 2026-01-07).',
    'The vendor is the issuer (請求元 / 発行元, next to お振込先 and the 登録番号 T + 13 digits). The customer is the addressee (… 御中). Put only the supplier registration number in vendor.taxId.',
    'Keep Japanese text exactly as printed: line item descriptions, units (式, 個, 本, 時間 …), vendor/customer names and addresses. Do not translate them; the accounting staff and the partner master use Japanese. name and originalName are both the name as printed.',
    'For each line item set taxCode to "T10" for 10% or "T08" for the 8% reduced rate (marked ※ or 軽減税率). Use null if it cannot be determined.',
    'If there are handwritten notes, stamps, strikethroughs or manual corrections on amounts, dates or bank details, extract the intended final values if legible, keep confidenceScore below 85, and explain the edit in confidenceNotes.',
    'Set confidenceScore (0-100) honestly: 90-100 when crisp and unambiguous, 70-89 if handwriting/stamps/faint scans exist, and below 70 if key totals, dates, or identifiers are blurry or uncertain.',
    'Write summary and confidenceNotes in short English for the reviewer. confidenceNotes is null when there is nothing to flag.',
  ];

  if (customInstructions.trim()) {
    promptLines.push(`Additional user instructions: ${customInstructions.trim()}`);
  }

  const textBlock: Interactions.Content = {
    type: 'text',
    text: promptLines.join('\n'),
  };

  if (DOCUMENT_MIME_TYPES.has(mimeType)) {
    return [
      {
        type: 'document',
        data: file.buffer.toString('base64'),
        mime_type: mimeType,
      },
      textBlock,
    ];
  }

  return [
    {
      type: 'image',
      data: file.buffer.toString('base64'),
      mime_type: mimeType,
    },
    textBlock,
  ];
}

async function callExtractionModel(
  ai: GoogleGenAI,
  model: string,
  input: Interactions.Content[]
): Promise<string> {
  const systemInstruction =
    'You extract data from Japanese supplier invoices for an accounts-payable system. Copy Japanese text exactly as printed, never guess numbers, and return valid JSON matching the requested schema.';

  const interaction = await ai.interactions.create(
    {
      model,
      system_instruction: systemInstruction,
      input,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: invoiceSchema,
      },
      generation_config: {
        thinking_level: thinkingLevelForModel(model),
      },
      store: false,
    },
    {
      timeout_ms: env.extraction.requestTimeoutMs,
      // No SDK retries: retry and backoff are handled by the shared gate in gemini.gate.ts
      retries: { strategy: 'none' },
    }
  );

  if (!interaction.output_text) {
    throw new Error('Extraction service returned an empty response.');
  }
  return interaction.output_text;
}

/** Extracts structured invoice data from an uploaded file with model fallback on transient errors. */
export async function analyzeInvoice({
  file,
  apiKey,
  requestedModel: requestedModelRaw = '',
  allowFallback = true,
  customInstructions = '',
}: AnalyzeInvoiceParams): Promise<AnalyzeInvoiceResult> {
  const startedAt = Date.now();
  const requestedModel = env.extraction.allowedModels.has(requestedModelRaw.trim())
    ? requestedModelRaw.trim()
    : env.extraction.defaultModel;

  const ai = new GoogleGenAI({ apiKey });
  const input = buildInvoiceInput(file, customInstructions);

  // Free-tier Gemini returns 503 "high demand" / 429 in bursts. Per round: try each model once
  // (they have separate capacity), switching immediately on a temporary error. If the whole
  // chain fails, the shared gate slows the server down and we wait with exponential backoff
  // (or Google's retryDelay) before the next round.
  const MAX_ROUNDS = 4;
  const models = modelChain(requestedModel, allowFallback);
  let lastErr: unknown;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    for (const candidateModel of models) {
      try {
        const rawJson = await withGeminiSlot(() => callExtractionModel(ai, candidateModel, input));
        reportGeminiSuccess();
        const extracted = JSON.parse(rawJson) as InvoiceExtraction;
        const accountingStatus = await getAccountingStatus();
        const verification = verifyAndPrepareInvoice(
          extracted,
          accountingStatus.partners,
          accountingStatus.invoices
        );

        return {
          model: candidateModel,
          requestedModel,
          usedFallback: candidateModel !== requestedModel,
          durationMs: Date.now() - startedAt,
          fileName: file.originalname,
          mimeType: normalizeMimeType(file.mimetype),
          extracted,
          verification,
          rawJson,
        };
      } catch (err) {
        lastErr = err;
        if (!isTransientError(err)) {
          // Bad key, bad request, invalid JSON etc. will not fix themselves on retry
          throw err;
        }
      }
    }

    const waitMs = reportGeminiOverload(round, lastErr);
    if (round < MAX_ROUNDS - 1) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  const detail = extractReadableErrorMessage(lastErr, 'Service unavailable');
  throw Object.assign(
    new Error(
      `Gemini is overloaded right now (tried ${models.join(', ')} ${MAX_ROUNDS} times with backoff). ` +
        `This is a temporary capacity limit on Google's side, common on the free tier. ` +
        `The batch will retry this invoice automatically; if it still fails, run the batch again in a minute. Last error: ${detail}`
    ),
    { status: 503 }
  );
}

export interface BatchFileItemResult {
  fileName: string;
  ok: boolean;
  status: 'posted' | 'ready' | 'needs_review' | 'error';
  analysis?: AnalyzeInvoiceResult;
  postedRecord?: AccountingRegisteredRecord;
  error?: string;
}

export interface AnalyzeBatchResult {
  total: number;
  succeeded: number;
  failed: number;
  posted: number;
  ready: number;
  needsReview: number;
  results: BatchFileItemResult[];
}

/** Extracts, verifies, and optionally auto-posts a batch of invoice files with bounded concurrency. */
export async function analyzeInvoiceBatch({
  files,
  apiKey,
  requestedModel = '',
  allowFallback = true,
  customInstructions = '',
  autoPost = false,
  concurrency = 2,
}: {
  files: Express.Multer.File[];
  apiKey: string;
  requestedModel?: string;
  allowFallback?: boolean;
  customInstructions?: string;
  autoPost?: boolean;
  concurrency?: number;
}): Promise<AnalyzeBatchResult> {
  const results = new Array<BatchFileItemResult>(files.length);
  const workerCount = Math.max(1, Math.min(concurrency, files.length));
  let cursor = 0;

  // Step 1: Extract in bounded parallel workers
  const runWorker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= files.length) break;
      const file = files[idx];
      try {
        const analysis = await analyzeInvoice({
          file,
          apiKey,
          requestedModel,
          allowFallback,
          customInstructions,
        });
        const status =
          analysis.verification.reviewDecision === 'auto_ready' ? 'ready' : 'needs_review';
        results[idx] = {
          fileName: file.originalname,
          ok: true,
          status,
          analysis,
        };
      } catch (err) {
        results[idx] = {
          fileName: file.originalname,
          ok: false,
          status: 'error',
          error: err instanceof Error ? err.message : 'Failed to analyze invoice.',
        };
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  // Step 2: Re-check duplicates sequentially across the batch and optionally auto-post
  const accountingStatus = await getAccountingStatus();
  const seenInvoices = [...accountingStatus.invoices];

  for (let i = 0; i < results.length; i++) {
    const item = results[i];
    if (!item.ok || !item.analysis) continue;

    const dupCheck = checkDuplicateRisk(item.analysis.verification.suggestedPayload, seenInvoices);
    if (dupCheck.status !== 'none') {
      const hadExact = item.analysis.verification.reviewReasons.some((r) =>
        r.startsWith('Exact duplicate')
      );
      const hadNear = item.analysis.verification.reviewReasons.some((r) =>
        r.startsWith('Potential typo')
      );
      item.analysis.verification.duplicateRisk = dupCheck;
      item.analysis.verification.reviewDecision = 'needs_review';
      const dupReason =
        dupCheck.status === 'exact'
          ? 'Exact duplicate of an existing or earlier batch invoice'
          : 'Potential typo / near-duplicate of an existing or earlier batch invoice';
      if (
        (dupCheck.status === 'exact' && !hadExact) ||
        (dupCheck.status === 'near' && !hadNear)
      ) {
        item.analysis.verification.reviewReasons.push(dupReason);
      }
      item.status = 'needs_review';
    }

    if (autoPost && accountingStatus.online && item.status === 'ready') {
      const postRes = await postAccountingInvoice(item.analysis.verification.suggestedPayload);
      if (postRes.ok && postRes.response?.data) {
        item.status = 'posted';
        item.postedRecord = postRes.response.data;
        seenInvoices.push(postRes.response.data);
      } else {
        item.status = 'needs_review';
        const msg =
          postRes.networkError ||
          postRes.response?.error?.message ||
          'Accounting API rejected auto-post';
        item.analysis.verification.reviewDecision = 'needs_review';
        item.analysis.verification.reviewReasons.push(msg);
      }
    } else if (item.analysis.verification.suggestedPayload.invoice_number) {
      // Track in-batch entries so subsequent batch files catch intra-batch duplicates too
      seenInvoices.push({
        accounting_id: `BATCH-${i + 1}`,
        partner_code: item.analysis.verification.suggestedPayload.partner_code,
        invoice_number: item.analysis.verification.suggestedPayload.invoice_number,
        issue_date: item.analysis.verification.suggestedPayload.issue_date,
        due_date: item.analysis.verification.suggestedPayload.due_date,
        currency: item.analysis.verification.suggestedPayload.currency,
        subtotal: item.analysis.verification.suggestedPayload.subtotal,
        tax_amount: item.analysis.verification.suggestedPayload.tax_amount,
        total_amount: item.analysis.verification.suggestedPayload.total_amount,
        line_count: item.analysis.verification.suggestedPayload.lines.length,
      });
    }
  }

  return {
    total: results.length,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    posted: results.filter((r) => r.status === 'posted').length,
    ready: results.filter((r) => r.status === 'ready').length,
    needsReview: results.filter((r) => r.status === 'needs_review').length,
    results,
  };
}
