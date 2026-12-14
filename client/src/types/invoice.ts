export interface InvoiceLineItem {
  description: string;
  unit?: string | null;
  quantity: number | null;
  unitPrice: number | null;
  amount: number | null;
  taxCode?: string | null;
}

export interface InvoiceParty {
  name: string | null;
  originalName?: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  taxId: string | null;
}

export interface InvoiceExtraction {
  vendor: InvoiceParty;
  customer: InvoiceParty;
  invoiceNumber: string | null;
  purchaseOrderNumber: string | null;
  issueDate: string | null;
  dueDate: string | null;
  currency: string | null;
  subtotal: number | null;
  taxAmount: number | null;
  discountAmount: number | null;
  totalAmount: number | null;
  amountPaid: number | null;
  balanceDue: number | null;
  paymentTerms: string | null;
  paymentMethod: string | null;
  lineItems: InvoiceLineItem[];
  notes: string | null;
  detectedLanguage: string | null;
  summary: string;
  confidenceScore: number;
  confidenceNotes: string | null;
}

export interface AccountingPartner {
  partner_code: string;
  name: string;
  aliases: string[];
  registration_no: string;
}

export interface AccountingLineItem {
  description: string;
  unit: string;
  quantity: number | null;
  unit_price: number | null;
  amount: number;
  tax_code: string;
}

export interface AccountingInvoicePayload {
  partner_code: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  currency: string;
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  lines: AccountingLineItem[];
}

export interface AccountingRegisteredRecord {
  accounting_id: string;
  partner_code: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  currency?: string;
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  line_count: number;
  created_at?: string;
}

export interface AccountingApiError {
  code: string;
  message: string;
  details?: unknown;
}

export interface AccountingApiBody<T = unknown> {
  success: boolean;
  data: T | null;
  error: AccountingApiError | null;
}

export interface AccountingApiResult {
  ok: boolean;
  status: number;
  payload: AccountingInvoicePayload;
  response: AccountingApiBody<AccountingRegisteredRecord> | null;
  networkError?: string;
}

export interface AccountingStatus {
  online: boolean;
  registeredCount: number;
  partners: AccountingPartner[];
  invoices: AccountingRegisteredRecord[];
  error?: string;
}

export interface PayloadValidationResult {
  valid: boolean;
  issues: string[];
}

export interface ConfidenceEvaluation {
  score: number;
  modelScore: number;
  tier: 'high' | 'medium' | 'low';
  reasons: string[];
}

export interface DuplicateMatch {
  accounting_id: string;
  partner_code: string;
  invoice_number: string;
  issue_date: string;
  total_amount: number;
  reason: string;
}

export interface DuplicateRiskResult {
  status: 'none' | 'exact' | 'near';
  matches: DuplicateMatch[];
}

export interface InvoiceVerificationSummary {
  confidence: ConfidenceEvaluation;
  suggestedPayload: AccountingInvoicePayload;
  validation: PayloadValidationResult;
  duplicateRisk: DuplicateRiskResult;
  reviewDecision: 'auto_ready' | 'needs_review';
  reviewReasons: string[];
}

export interface InvoiceAnalysisResponse {
  model: string;
  requestedModel?: string;
  usedFallback?: boolean;
  durationMs?: number;
  fileName: string;
  mimeType: string;
  extracted: InvoiceExtraction;
  verification?: InvoiceVerificationSummary;
  rawJson: string;
}

export interface HealthStatus {
  ok: boolean;
  hasServerKey: boolean;
  accountingOnline?: boolean;
}
