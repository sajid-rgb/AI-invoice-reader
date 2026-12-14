import type {
  AccountingInvoicePayload,
  AccountingPartner,
  AccountingRegisteredRecord,
  ConfidenceEvaluation,
  DuplicateMatch,
  DuplicateRiskResult,
  InvoiceExtraction,
  InvoiceVerificationSummary,
  PayloadValidationResult,
} from '../../shared/types.ts';

// Sample Trading Co. is a Japanese company: every invoice is in JPY, and the accounting
// API accepts only integer yen amounts and the tax codes T10 / T08.
export const SUPPORTED_CURRENCY = 'JPY';

export const TAX_RATES: Record<string, number> = {
  T10: 0.1,
  T08: 0.08,
};

export function roundMoney(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

export function amountsEqual(a: number, b: number): boolean {
  return Math.round(a) === Math.round(b);
}

function normalizeCompanyName(value?: string | null): string {
  if (!value) return '';
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000.,\-_'"()（）]+/g, '')
    .replace(/(株式会社|有限会社|合同会社|合資会社|合名会社|株|有)/g, '')
    .replace(/(coltd|inc|corp|corporation|llc|ltd)$/g, '');
}

function normalizeRegNo(value?: string | null): string {
  return (value || '').normalize('NFKC').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Matches extracted vendor details against the accounting partner master (never matches customer fields). */
export function matchAccountingPartner(
  extracted: InvoiceExtraction,
  partners: AccountingPartner[]
): string {
  if (partners.length === 0) return '';

  const vendorReg = normalizeRegNo(extracted.vendor.taxId);
  if (vendorReg) {
    const byReg = partners.find((p) => normalizeRegNo(p.registration_no) === vendorReg);
    if (byReg) return byReg.partner_code;
  }

  const vendorNames = [extracted.vendor.originalName, extracted.vendor.name]
    .map(normalizeCompanyName)
    .filter((n) => n.length >= 2);

  if (vendorNames.length === 0) return '';

  // Prefer exact normalized match before substring fallback
  for (const partner of partners) {
    const candidates = [partner.name, ...partner.aliases]
      .map(normalizeCompanyName)
      .filter((n) => n.length >= 2);
    if (candidates.some((c) => vendorNames.some((v) => v === c))) {
      return partner.partner_code;
    }
  }

  for (const partner of partners) {
    const candidates = [partner.name, ...partner.aliases]
      .map(normalizeCompanyName)
      .filter((n) => n.length >= 2);
    if (candidates.some((c) => vendorNames.some((v) => v.includes(c) || c.includes(v)))) {
      return partner.partner_code;
    }
  }

  return '';
}

function inferDefaultTaxCode(preliminarySubtotal: number, taxAmount: number | null): string {
  if (taxAmount === null || preliminarySubtotal <= 0) return 'T10';
  for (const code of ['T10', 'T08']) {
    if (amountsEqual(taxAmount, Math.floor(preliminarySubtotal * TAX_RATES[code]))) {
      return code;
    }
  }
  // Mixed rates or a mismatch: default to T10 and let validation surface the tax difference.
  return 'T10';
}

function normalizeLineTaxCode(rawTax: string | null | undefined, fallbackCode: string): string {
  const upper = (rawTax || '').normalize('NFKC').trim().toUpperCase();
  if (!upper) return fallbackCode;
  if (upper in TAX_RATES) return upper;
  if (upper.includes('10')) return 'T10';
  if (upper.includes('8') || upper.includes('軽減') || upper.includes('※')) return 'T08';
  // Anything else (e.g. exempt) is not supported by the accounting API: keep it so validation flags it.
  return upper;
}

/** Mirrors the accounting API: tax per tax code on that code's subtotal, rounded down. */
export function computeTaxFromLines(lines: AccountingInvoicePayload['lines']): number {
  const byCode = new Map<string, number>();
  for (const line of lines) {
    byCode.set(line.tax_code, (byCode.get(line.tax_code) || 0) + (Number(line.amount) || 0));
  }
  let tax = 0;
  for (const [code, codeSubtotal] of byCode.entries()) {
    tax += Math.floor(codeSubtotal * (TAX_RATES[code] ?? 0));
  }
  return tax;
}

function integerQuantityAndPrice(
  quantity: number | null,
  unitPrice: number | null
): { quantity: number | null; unit_price: number | null } {
  const q = quantity !== null && Number.isFinite(quantity) ? quantity : null;
  const p = unitPrice !== null && Number.isFinite(unitPrice) ? unitPrice : null;
  if ((q !== null && !Number.isInteger(q)) || (p !== null && !Number.isInteger(p))) {
    return { quantity: null, unit_price: null };
  }
  return { quantity: q, unit_price: p };
}

/** Converts an extracted invoice into a candidate accounting API payload. */
export function buildAccountingPayload(
  extracted: InvoiceExtraction,
  partners: AccountingPartner[]
): AccountingInvoicePayload {
  const partnerCode = matchAccountingPartner(extracted, partners);
  const currency = (extracted.currency || 'JPY').trim().toUpperCase();

  const amounts = extracted.lineItems.map((item) => {
    if (item.amount !== null && Number.isFinite(item.amount)) {
      return roundMoney(item.amount);
    }
    if (
      item.quantity !== null &&
      Number.isFinite(item.quantity) &&
      item.unitPrice !== null &&
      Number.isFinite(item.unitPrice)
    ) {
      return roundMoney(item.quantity * item.unitPrice);
    }
    return 0;
  });

  const lineSum = roundMoney(amounts.reduce((a, b) => a + b, 0));
  const preliminarySubtotal =
    extracted.subtotal !== null ? roundMoney(extracted.subtotal) : lineSum;

  const inferredTaxCode = inferDefaultTaxCode(preliminarySubtotal, extracted.taxAmount);

  const lines: AccountingInvoicePayload['lines'] = extracted.lineItems.map((item, idx) => ({
    description: item.description?.trim() || `Item ${idx + 1}`,
    unit: item.unit?.trim() || 'pcs',
    // The API accepts only integer quantity / unit_price. For fractional values (e.g. 1.5 hours)
    // send both as null and keep the printed line amount, which is what the API recalculates from.
    ...integerQuantityAndPrice(item.quantity, item.unitPrice),
    amount: amounts[idx],
    tax_code: normalizeLineTaxCode(item.taxCode, inferredTaxCode),
  }));

  // Include explicit discount line only when invoice lines represent pre-discount amounts
  const discount =
    extracted.discountAmount !== null &&
    Number.isFinite(extracted.discountAmount) &&
    extracted.discountAmount > 0
      ? roundMoney(extracted.discountAmount)
      : 0;
  if (
    discount > 0 &&
    extracted.subtotal !== null &&
    !amountsEqual(lineSum, preliminarySubtotal) &&
    amountsEqual(lineSum - discount, preliminarySubtotal)
  ) {
    lines.push({
      description: 'Discount',
      unit: 'lot',
      quantity: null,
      unit_price: null,
      amount: -discount,
      tax_code: inferredTaxCode,
    });
  }

  const subtotal =
    extracted.subtotal !== null
      ? roundMoney(extracted.subtotal)
      : roundMoney(lines.reduce((sum, l) => sum + l.amount, 0));

  const computedTax = computeTaxFromLines(lines);
  const taxAmount =
    extracted.taxAmount !== null ? roundMoney(extracted.taxAmount) : computedTax;
  const totalAmount =
    extracted.totalAmount !== null
      ? roundMoney(extracted.totalAmount)
      : roundMoney(subtotal + taxAmount);

  const issueDate = extracted.issueDate || '';
  // Never silently copy issueDate into dueDate; force missing due dates to surface for review
  const dueDate = extracted.dueDate || '';

  return {
    partner_code: partnerCode,
    invoice_number: (extracted.invoiceNumber || '').trim(),
    issue_date: issueDate,
    due_date: dueDate,
    currency,
    subtotal,
    tax_amount: taxAmount,
    total_amount: totalAmount,
    lines,
  };
}

export function validateAccountingPayload(
  payload: AccountingInvoicePayload,
  partners: AccountingPartner[]
): PayloadValidationResult {
  const issues: string[] = [];
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const currency = (payload.currency || '').trim().toUpperCase();

  if (!payload.partner_code.trim()) {
    issues.push('Partner code is required.');
  } else if (
    partners.length > 0 &&
    !partners.some((p) => p.partner_code === payload.partner_code.trim())
  ) {
    issues.push(`Partner code "${payload.partner_code}" was not found in the partner list.`);
  }

  if (!payload.invoice_number.trim()) {
    issues.push('Invoice number is required.');
  }

  if (!dateRe.test(payload.issue_date)) {
    issues.push('Issue date must be formatted as YYYY-MM-DD.');
  }
  if (!dateRe.test(payload.due_date)) {
    issues.push('Due date must be formatted as YYYY-MM-DD.');
  }
  if (
    dateRe.test(payload.issue_date) &&
    dateRe.test(payload.due_date) &&
    payload.due_date < payload.issue_date
  ) {
    issues.push('Due date cannot be earlier than issue date.');
  }

  if (currency !== SUPPORTED_CURRENCY) {
    issues.push(`Currency "${payload.currency || '—'}" is not supported: only JPY invoices can be registered.`);
  }

  if (payload.lines.length === 0) {
    issues.push('At least one line item is required.');
  }

  payload.lines.forEach((line, idx) => {
    if (!line.description.trim()) issues.push(`Line ${idx + 1}: description is required.`);
    if (!line.unit.trim()) issues.push(`Line ${idx + 1}: unit is required.`);
    if (!(line.tax_code in TAX_RATES)) {
      issues.push(`Line ${idx + 1}: tax code "${line.tax_code}" must be T10 or T08.`);
    }
    for (const field of ['quantity', 'unit_price'] as const) {
      const value = line[field];
      if (value !== null && !Number.isInteger(value)) {
        issues.push(
          `Line ${idx + 1}: ${field} must be a whole number or empty (the accounting API rejects decimals).`
        );
      }
    }
    if (!Number.isFinite(line.amount)) {
      issues.push(`Line ${idx + 1}: amount must be a valid number.`);
    } else if (!Number.isInteger(line.amount)) {
      issues.push(`Line ${idx + 1}: amount must be a whole yen amount.`);
    }
  });

  const expectedSubtotal = roundMoney(payload.lines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0));
  if (!amountsEqual(payload.subtotal, expectedSubtotal)) {
    issues.push(
      `Subtotal (${payload.subtotal}) does not match sum of lines (${expectedSubtotal}).`
    );
  }

  const expectedTax = computeTaxFromLines(payload.lines);
  if (!amountsEqual(payload.tax_amount, expectedTax)) {
    issues.push(
      `Tax (${payload.tax_amount}) does not match recalculated tax (${expectedTax}).`
    );
  }

  const expectedTotal = roundMoney(expectedSubtotal + expectedTax);
  if (!amountsEqual(payload.total_amount, expectedTotal)) {
    issues.push(
      `Total (${payload.total_amount}) does not match subtotal + tax (${expectedTotal}).`
    );
  }

  return { valid: issues.length === 0, issues };
}

export function computeVerifiedConfidence(extracted: InvoiceExtraction): ConfidenceEvaluation {
  const raw =
    typeof extracted.confidenceScore === 'number' && Number.isFinite(extracted.confidenceScore)
      ? Math.round(extracted.confidenceScore)
      : 80;
  const modelScore = Math.max(0, Math.min(100, raw));
  let score = modelScore;
  const reasons: string[] = [];

  if (!extracted.invoiceNumber?.trim()) {
    score -= 15;
    reasons.push('Missing invoice number (-15)');
  }
  if (!extracted.issueDate || !/^\d{4}-\d{2}-\d{2}$/.test(extracted.issueDate)) {
    score -= 10;
    reasons.push('Missing or non-standard issue date (-10)');
  }
  if (!extracted.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(extracted.dueDate)) {
    score -= 10;
    reasons.push('Missing or non-standard due date (-10)');
  }
  if (!extracted.vendor.name?.trim() && !extracted.vendor.originalName?.trim()) {
    score -= 10;
    reasons.push('Missing vendor name (-10)');
  }
  if (extracted.totalAmount === null || extracted.lineItems.length === 0) {
    score -= 20;
    reasons.push('Missing total amount or line items (-20)');
  }

  if (extracted.lineItems.some((item) => item.amount === null && (item.quantity === null || item.unitPrice === null))) {
    score -= 15;
    reasons.push('One or more line items are missing an amount (-15)');
  }

  if (extracted.lineItems.length > 0 && extracted.subtotal !== null) {
    const lineSum = extracted.lineItems.reduce(
      (sum, item) =>
        sum + (item.amount ?? (item.quantity !== null && item.unitPrice !== null ? item.quantity * item.unitPrice : 0)),
      0
    );
    const discount = extracted.discountAmount && extracted.discountAmount > 0 ? extracted.discountAmount : 0;
    if (
      !amountsEqual(lineSum, extracted.subtotal) &&
      !(discount > 0 && amountsEqual(lineSum - discount, extracted.subtotal))
    ) {
      score -= 20;
      reasons.push('Line items sum does not match subtotal (-20)');
    }
  }

  if (
    extracted.subtotal !== null &&
    extracted.taxAmount !== null &&
    extracted.totalAmount !== null
  ) {
    if (!amountsEqual(extracted.subtotal + extracted.taxAmount, extracted.totalAmount)) {
      score -= 15;
      reasons.push('Subtotal + tax does not equal total (-15)');
    }
  }

  if (extracted.confidenceNotes?.trim() && score > 84) {
    score = 84;
    reasons.push('Capped at 84% due to review notes');
  }

  score = Math.max(0, Math.min(100, score));
  const tier: ConfidenceEvaluation['tier'] =
    score >= 85 ? 'high' : score >= 65 ? 'medium' : 'low';

  return { score, modelScore, tier, reasons };
}

function normalizeInvoiceNumberStrict(num: string): string {
  return num.normalize('NFKC').trim().toUpperCase();
}

function normalizeInvoiceNumberLoose(num: string): string {
  return normalizeInvoiceNumberStrict(num)
    .replace(/[\s\-_./]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

/** Detects exact duplicates and likely typo/re-scan near-duplicates against posted ledger records. */
export function checkDuplicateRisk(
  payload: Pick<AccountingInvoicePayload, 'partner_code' | 'invoice_number' | 'issue_date' | 'total_amount' | 'currency'>,
  existingInvoices: AccountingRegisteredRecord[]
): DuplicateRiskResult {
  const partnerCode = payload.partner_code.trim();
  const strictNum = normalizeInvoiceNumberStrict(payload.invoice_number);
  if (!partnerCode || existingInvoices.length === 0) {
    return { status: 'none', matches: [] };
  }

  const looseNum = normalizeInvoiceNumberLoose(payload.invoice_number);
  const matches: DuplicateMatch[] = [];
  let hasExact = false;

  for (const existing of existingInvoices) {
    if (existing.partner_code !== partnerCode) continue;

    const existingStrict = normalizeInvoiceNumberStrict(existing.invoice_number);
    if (strictNum && existingStrict === strictNum) {
      hasExact = true;
      matches.push({
        accounting_id: existing.accounting_id,
        partner_code: existing.partner_code,
        invoice_number: existing.invoice_number,
        issue_date: existing.issue_date,
        total_amount: existing.total_amount,
        reason: 'Exact match on partner code and invoice number',
      });
      continue;
    }

    const existingLoose = normalizeInvoiceNumberLoose(existing.invoice_number);
    if (looseNum && existingLoose && looseNum === existingLoose) {
      matches.push({
        accounting_id: existing.accounting_id,
        partner_code: existing.partner_code,
        invoice_number: existing.invoice_number,
        issue_date: existing.issue_date,
        total_amount: existing.total_amount,
        reason: 'Invoice number matches after ignoring dashes/spaces or O/0, I/1 lookalikes',
      });
      continue;
    }

    if (
      looseNum.length >= 5 &&
      existingLoose.length >= 5 &&
      levenshtein(looseNum, existingLoose) <= 1 &&
      (amountsEqual(existing.total_amount, payload.total_amount) ||
        (Boolean(payload.issue_date) && existing.issue_date === payload.issue_date))
    ) {
      matches.push({
        accounting_id: existing.accounting_id,
        partner_code: existing.partner_code,
        invoice_number: existing.invoice_number,
        issue_date: existing.issue_date,
        total_amount: existing.total_amount,
        reason: `Possible 1-character typo of posted invoice ${existing.invoice_number}`,
      });
      continue;
    }

    if (
      payload.issue_date &&
      existing.issue_date === payload.issue_date &&
      amountsEqual(existing.total_amount, payload.total_amount)
    ) {
      matches.push({
        accounting_id: existing.accounting_id,
        partner_code: existing.partner_code,
        invoice_number: existing.invoice_number,
        issue_date: existing.issue_date,
        total_amount: existing.total_amount,
        reason: 'Same supplier, issue date, and total amount as an already posted invoice',
      });
    }
  }

  return {
    status: hasExact ? 'exact' : matches.length > 0 ? 'near' : 'none',
    matches,
  };
}

/** Runs complete server-side verification and decides whether human review is required. */
export function verifyAndPrepareInvoice(
  extracted: InvoiceExtraction,
  partners: AccountingPartner[],
  existingInvoices: AccountingRegisteredRecord[]
): InvoiceVerificationSummary {
  const confidence = computeVerifiedConfidence(extracted);
  const suggestedPayload = buildAccountingPayload(extracted, partners);
  const validation = validateAccountingPayload(suggestedPayload, partners);
  const duplicateRisk = checkDuplicateRisk(suggestedPayload, existingInvoices);

  const reviewReasons: string[] = [];
  if (confidence.tier !== 'high') {
    reviewReasons.push(`Confidence score is ${confidence.score}% (${confidence.tier})`);
  }
  if (extracted.confidenceNotes?.trim()) {
    reviewReasons.push(`Extraction note: ${extracted.confidenceNotes.trim()}`);
  }
  if (extracted.detectedLanguage && extracted.detectedLanguage.trim().toLowerCase() !== 'japanese') {
    reviewReasons.push(
      `Detected language is ${extracted.detectedLanguage}: only Japanese invoices are supported`
    );
  }
  if (!validation.valid) {
    reviewReasons.push(...validation.issues);
  }
  if (duplicateRisk.status === 'exact') {
    reviewReasons.push('Exact duplicate of an already posted invoice');
  } else if (duplicateRisk.status === 'near') {
    reviewReasons.push('Potential typo / near-duplicate of a posted invoice');
  }

  return {
    confidence,
    suggestedPayload,
    validation,
    duplicateRisk,
    reviewDecision: reviewReasons.length === 0 ? 'auto_ready' : 'needs_review',
    reviewReasons,
  };
}
