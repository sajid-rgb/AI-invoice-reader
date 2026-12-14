import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  AccountingPartner,
  AccountingRegisteredRecord,
  InvoiceExtraction,
} from '../../shared/types.ts';
import {
  buildAccountingPayload,
  checkDuplicateRisk,
  computeTaxFromLines,
  matchAccountingPartner,
  validateAccountingPayload,
  verifyAndPrepareInvoice,
} from './invoice.verify.ts';

const SAMPLE_PARTNERS: AccountingPartner[] = [
  {
    partner_code: 'P-1001',
    name: '株式会社山田製作所',
    aliases: ['ヤマダ製作所', '山田製作所'],
    registration_no: 'T1010001000101',
  },
  {
    partner_code: 'P-1003',
    name: '東京フーズ株式会社',
    aliases: ['東京フーズ'],
    registration_no: 'T3030003000303',
  },
];

function makeExtraction(overrides: Partial<InvoiceExtraction> = {}): InvoiceExtraction {
  return {
    vendor: {
      name: 'Yamada Manufacturing Co., Ltd.',
      originalName: '株式会社山田製作所',
      address: 'Tokyo',
      email: null,
      phone: null,
      taxId: 'T1010001000101',
    },
    customer: {
      name: 'Sample Trading Co., Ltd.',
      originalName: 'サンプルトレーディング株式会社',
      address: null,
      email: null,
      phone: null,
      taxId: 'T9999999999999',
    },
    invoiceNumber: 'YM-2026-0107',
    purchaseOrderNumber: null,
    issueDate: '2026-01-07',
    dueDate: '2026-02-28',
    currency: 'JPY',
    subtotal: 168000,
    taxAmount: 16800,
    discountAmount: null,
    totalAmount: 184800,
    amountPaid: null,
    balanceDue: null,
    paymentTerms: null,
    paymentMethod: null,
    lineItems: [
      {
        description: 'Precision part A-100',
        unit: 'pcs',
        quantity: 120,
        unitPrice: 1250,
        amount: 150000,
        taxCode: 'T10',
      },
      {
        description: 'Packing and freight',
        unit: 'lot',
        quantity: null,
        unitPrice: null,
        amount: 18000,
        taxCode: 'T10',
      },
    ],
    notes: null,
    detectedLanguage: 'Japanese',
    summary: 'Precision parts and packing invoice.',
    confidenceScore: 95,
    confidenceNotes: null,
    ...overrides,
  };
}

test('matchAccountingPartner matches vendor registration_no and ignores customer taxId', () => {
  const wrongVendorRightCustomer = makeExtraction({
    vendor: {
      name: 'Unknown Vendor',
      originalName: '未知の会社',
      address: null,
      email: null,
      phone: null,
      taxId: null,
    },
    customer: {
      name: 'Yamada',
      originalName: '株式会社山田製作所',
      address: null,
      email: null,
      phone: null,
      taxId: 'T1010001000101',
    },
  });
  assert.equal(matchAccountingPartner(wrongVendorRightCustomer, SAMPLE_PARTNERS), '');

  const normalizedVendorName = makeExtraction({
    vendor: {
      name: 'Tokyo Foods',
      originalName: '（株）東京フーズ',
      address: null,
      email: null,
      phone: null,
      taxId: null,
    },
  });
  assert.equal(matchAccountingPartner(normalizedVendorName, SAMPLE_PARTNERS), 'P-1003');
});

test('computeTaxFromLines floors tax per tax code for mixed T10 and T08 lines', () => {
  const tax = computeTaxFromLines(
    [
      {
        description: 'Food item',
        unit: 'box',
        quantity: 1,
        unit_price: 1005,
        amount: 1005,
        tax_code: 'T08',
      },
      {
        description: 'Delivery',
        unit: 'lot',
        quantity: 1,
        unit_price: 505,
        amount: 505,
        tax_code: 'T10',
      },
    ],
  );
  // floor(1005 * 0.08) = 80, floor(505 * 0.10) = 50 -> 130
  assert.equal(tax, 130);
});

test('buildAccountingPayload nulls fractional quantity for the API, handles discount, and avoids silent dueDate fallback', () => {
  const extraction = makeExtraction({
    dueDate: null,
    discountAmount: 2000,
    subtotal: 166000,
    taxAmount: 16600,
    totalAmount: 182600,
    lineItems: [
      {
        description: 'Consulting hours',
        unit: 'hrs',
        quantity: 1.5,
        unitPrice: 100000,
        amount: 150000,
        taxCode: 'T10',
      },
      {
        description: 'Setup',
        unit: 'lot',
        quantity: 1,
        unitPrice: 18000,
        amount: 18000,
        taxCode: 'T10',
      },
    ],
  });

  const payload = buildAccountingPayload(extraction, SAMPLE_PARTNERS);
  assert.equal(payload.due_date, '');
  // The accounting API rejects non-integer quantity/unit_price: send null and keep the line amount
  assert.equal(payload.lines[0].quantity, null);
  assert.equal(payload.lines[0].unit_price, null);
  assert.equal(payload.lines[0].amount, 150000);
  assert.equal(payload.lines[1].quantity, 1);
  assert.equal(payload.lines.length, 3);
  assert.equal(payload.lines[2].amount, -2000);

  const verification = verifyAndPrepareInvoice(extraction, SAMPLE_PARTNERS, []);
  assert.equal(verification.reviewDecision, 'needs_review');
  assert.ok(verification.validation.issues.some((i) => i.includes('Due date')));
});

test('checkDuplicateRisk detects exact duplicates and typo/same-amount near duplicates', () => {
  const existing: AccountingRegisteredRecord[] = [
    {
      accounting_id: 'ACC-0001',
      partner_code: 'P-1001',
      invoice_number: 'YM-2026-0107',
      issue_date: '2026-01-07',
      due_date: '2026-02-28',
      currency: 'JPY',
      subtotal: 168000,
      tax_amount: 16800,
      total_amount: 184800,
      line_count: 2,
    },
  ];

  const exact = checkDuplicateRisk(
    {
      partner_code: 'P-1001',
      invoice_number: 'ym-2026-0107',
      issue_date: '2026-01-07',
      total_amount: 184800,
      currency: 'JPY',
    },
    existing
  );
  assert.equal(exact.status, 'exact');

  const typo = checkDuplicateRisk(
    {
      partner_code: 'P-1001',
      invoice_number: 'YM-2026-O107',
      issue_date: '2026-01-07',
      total_amount: 184800,
      currency: 'JPY',
    },
    existing
  );
  assert.equal(typo.status, 'near');

  const oneCharOffSameAmount = checkDuplicateRisk(
    {
      partner_code: 'P-1001',
      invoice_number: 'YM-2026-0108',
      issue_date: '2026-01-10',
      total_amount: 184800,
      currency: 'JPY',
    },
    existing
  );
  assert.equal(oneCharOffSameAmount.status, 'near');

  const sequentialDifferentInvoice = checkDuplicateRisk(
    {
      partner_code: 'P-1001',
      invoice_number: 'YM-2026-0108',
      issue_date: '2026-02-10',
      total_amount: 99999,
      currency: 'JPY',
    },
    existing
  );
  assert.equal(sequentialDifferentInvoice.status, 'none');
});

test('verifyAndPrepareInvoice marks clean high-confidence invoice auto_ready and flags review notes', () => {
  const clean = verifyAndPrepareInvoice(makeExtraction(), SAMPLE_PARTNERS, []);
  assert.equal(clean.reviewDecision, 'auto_ready');
  assert.equal(clean.confidence.tier, 'high');
  assert.equal(clean.validation.valid, true);

  const handwritten = verifyAndPrepareInvoice(
    makeExtraction({ confidenceScore: 92, confidenceNotes: 'Handwritten correction on date' }),
    SAMPLE_PARTNERS,
    []
  );
  assert.equal(handwritten.reviewDecision, 'needs_review');
  assert.equal(handwritten.confidence.score, 84);
});

test('validateAccountingPayload enforces accounting API constraints (JPY, T10/T08, integer quantity)', () => {
  const payload = buildAccountingPayload(makeExtraction({}), SAMPLE_PARTNERS);
  assert.deepEqual(validateAccountingPayload(payload, SAMPLE_PARTNERS).issues, []);

  const edited = {
    ...payload,
    currency: 'USD',
    lines: payload.lines.map((line, idx) =>
      idx === 0 ? { ...line, quantity: 2.5, tax_code: 'T05' } : line
    ),
  };
  const issues = validateAccountingPayload(edited, SAMPLE_PARTNERS).issues;
  assert.ok(issues.some((i) => i.includes('only JPY')));
  assert.ok(issues.some((i) => i.includes('must be T10 or T08')));
  assert.ok(issues.some((i) => i.includes('quantity must be a whole number')));
});
