import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AccountingApiResult,
  AccountingInvoicePayload,
  AccountingRegisteredRecord,
  AccountingStatus,
  InvoiceExtraction,
} from '../types/invoice.ts';
import {
  buildAccountingPayload,
  checkDuplicateRisk,
  formatMoney,
  recalculateAccountingTotals,
  roundMoney,
  validateAccountingPayload,
} from '../utils/format.ts';

interface AccountingPanelProps {
  extracted: InvoiceExtraction;
  accountingStatus: AccountingStatus | null;
  onStatusUpdated: () => void;
  onPosted?: (record: AccountingRegisteredRecord) => void;
  onDuplicateError?: (result: AccountingApiResult) => void;
  onSkip?: () => void;
}

function getReadableAccountingError(
  result: AccountingApiResult,
  extracted: InvoiceExtraction
): string {
  if (result.networkError) return result.networkError;
  const code = result.response?.error?.code;
  const rawMsg = result.response?.error?.message || 'Unknown error from accounting service.';

  if (
    code === 'PARTNER_NOT_FOUND' ||
    (code === 'VALIDATION_ERROR' && rawMsg.includes('partner_code'))
  ) {
    const vendorLabel =
      extracted.vendor.originalName || extracted.vendor.name || 'This supplier';
    const taxSuffix = extracted.vendor.taxId ? ` (Tax ID: ${extracted.vendor.taxId})` : '';
    return `Unregistered supplier: "${vendorLabel}"${taxSuffix} does not match any approved partner in the accounting master. Select an existing partner, ask an admin to onboard this supplier first, or click "Skip for now".`;
  }
  if (code === 'UNKNOWN_TAX_CODE') {
    return 'Unsupported tax code in line items. The accounting API only accepts T10 (10%) and T08 (8%). Please update the line tax codes.';
  }
  if (code === 'DUE_DATE_BEFORE_ISSUE_DATE') {
    return 'Due date is earlier than the issue date. Please check the dates against the source invoice.';
  }
  if (code === 'DUPLICATE_INVOICE') {
    return 'Duplicate invoice: this invoice number is already registered in the accounting ledger for this supplier.';
  }
  if (code === 'AMOUNT_MISMATCH') {
    return 'Subtotal, tax, or total does not match the amounts recalculated from the line items. Review the lines or click "Acknowledge & Submit" below.';
  }
  return rawMsg;
}

export function AccountingPanel({
  extracted,
  accountingStatus,
  onStatusUpdated,
  onPosted,
  onDuplicateError,
  onSkip,
}: AccountingPanelProps) {
  const partners = accountingStatus?.partners ?? [];
  const [draft, setDraft] = useState<AccountingInvoicePayload>(() =>
    buildAccountingPayload(extracted, partners)
  );
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [apiResult, setApiResult] = useState<AccountingApiResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [clearing, setClearing] = useState(false);

  // Reset draft and previous submission state whenever a new extraction arrives
  useEffect(() => {
    setDraft(buildAccountingPayload(extracted, partners));
    setApiResult(null);
    setIsModalOpen(false);
  }, [extracted]);

  // If partners finish loading after extraction and partner_code wasn't matched yet, try matching once
  useEffect(() => {
    if (partners.length > 0 && !draft.partner_code) {
      const remapped = buildAccountingPayload(extracted, partners);
      if (remapped.partner_code) {
        setDraft((prev) => ({ ...prev, partner_code: remapped.partner_code }));
      }
    }
  }, [partners, extracted, draft.partner_code]);

  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        setIsModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen, submitting]);

  const existingInvoices = accountingStatus?.invoices ?? [];
  const validation = useMemo(
    () => validateAccountingPayload(draft, partners),
    [draft, partners]
  );
  const duplicateRisk = useMemo(
    () => checkDuplicateRisk(draft, existingInvoices),
    [draft, existingInvoices]
  );
  const recalculatedDraft = useMemo(() => recalculateAccountingTotals(draft), [draft]);
  const hasAmountMismatch =
    apiResult?.response?.error?.code === 'AMOUNT_MISMATCH' ||
    recalculatedDraft.subtotal !== draft.subtotal ||
    recalculatedDraft.tax_amount !== draft.tax_amount ||
    recalculatedDraft.total_amount !== draft.total_amount;
  const printedTotalDiffers =
    extracted.totalAmount !== null &&
    extracted.totalAmount !== draft.total_amount;

  const moneyStep = '1'; // JPY: whole yen only

  const handleOpenModal = () => {
    onStatusUpdated();
    setIsModalOpen(true);
  };

  const submitPayload = async (payloadToSend: AccountingInvoicePayload) => {
    setSubmitting(true);
    try {
      const res = await fetch('/api/accounting/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payloadToSend),
      });
      const data = (await res.json()) as AccountingApiResult;
      setApiResult(data);
      onStatusUpdated();
      if (data.ok) {
        if (data.response?.data && onPosted) {
          onPosted(data.response.data);
        }
        setIsModalOpen(false);
      } else if (
        (data.status === 409 || data.response?.error?.code === 'DUPLICATE_INVOICE') &&
        onDuplicateError
      ) {
        setIsModalOpen(false);
        onDuplicateError(data);
      }
    } catch (err) {
      setApiResult({
        ok: false,
        status: 503,
        payload: payloadToSend,
        response: null,
        networkError: err instanceof Error ? err.message : 'Failed to post to accounting ledger',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSend = () => submitPayload(draft);

  const handleAcknowledgeAndSubmit = async () => {
    const reconciled = recalculateAccountingTotals(draft);
    setDraft(reconciled);
    await submitPayload(reconciled);
  };

  const handleClearInvoices = async () => {
    setClearing(true);
    try {
      await fetch('/api/accounting/invoices', { method: 'DELETE' });
      onStatusUpdated();
    } finally {
      setClearing(false);
    }
  };

  const updateLine = (
    index: number,
    patch: Partial<AccountingInvoicePayload['lines'][number]>
  ) => {
    setDraft((prev) => ({
      ...prev,
      lines: prev.lines.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    }));
  };

  const addLine = () => {
    setDraft((prev) => ({
      ...prev,
      lines: [
        ...prev.lines,
        {
          description: '',
          unit: 'pcs',
          quantity: 1,
          unit_price: 0,
          amount: 0,
          tax_code: 'T10',
        },
      ],
    }));
  };

  const removeLine = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      lines: prev.lines.filter((_, i) => i !== index),
    }));
  };

  const renderApiResultBanner = (result: AccountingApiResult) => (
    <div className={`accounting-status-box ${result.ok ? 'acc-ok' : 'acc-err'}`}>
      {result.ok ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
      <div className="accounting-status-content">
        {result.ok && result.response?.data ? (
          <>
            <div className="acc-title">
              Posted to Accounting Ledger — ID:{' '}
              <code>{result.response.data.accounting_id}</code>
            </div>
            <div className="acc-detail">
              Partner: <strong>{result.response.data.partner_code}</strong> • Invoice:{' '}
              <strong>{result.response.data.invoice_number}</strong> • Total:{' '}
              <strong>
                {formatMoney(
                  result.response.data.total_amount,
                  result.response.data.currency || draft.currency
                )}
              </strong>
            </div>
          </>
        ) : (
          <>
            <div className="acc-title">
              Accounting submission failed (HTTP {result.status})
              {result.response?.error?.code ? ` — ${result.response.error.code}` : ''}
            </div>
            <div className="acc-detail">
              {getReadableAccountingError(result, extracted)}
            </div>
            {result.response?.error?.details != null && (
              <pre className="acc-error-details">
                {JSON.stringify(result.response.error.details, null, 2)}
              </pre>
            )}
            {result.response?.error?.code === 'AMOUNT_MISMATCH' && (
              <div className="acc-ack-box">
                <div className="acc-ack-text">
                  The accounting API requires totals recalculated from line items (
                  <strong>{formatMoney(recalculatedDraft.total_amount, draft.currency)}</strong> vs{' '}
                  {formatMoney(draft.total_amount, draft.currency)}). Acknowledge this difference to
                  submit with the recalculated totals.
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleAcknowledgeAndSubmit}
                  disabled={submitting}
                >
                  {submitting ? (
                    <>
                      <Loader2 size={14} className="spin" />
                      Submitting...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={14} />
                      Acknowledge &amp; Submit (
                      {formatMoney(recalculatedDraft.total_amount, draft.currency)})
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="detail-card accounting-card">
        <div className="accounting-header">
          <div>
            <div className="detail-card-header" style={{ marginBottom: 2 }}>
              <span>Accounting Ledger</span>
            </div>
            <div className="accounting-sub">
              {accountingStatus?.online
                ? `Connected • ${accountingStatus.registeredCount} invoice(s) posted`
                : 'Accounting service offline — start the accounting service to post invoices.'}
            </div>
          </div>

          <div className="accounting-header-actions">
            <button type="button" className="btn-outline" onClick={onStatusUpdated}>
              <RefreshCw size={13} />
              Refresh
            </button>
            {(accountingStatus?.registeredCount ?? 0) > 0 && (
              <button
                type="button"
                className="btn-outline"
                onClick={handleClearInvoices}
                disabled={clearing}
              >
                <Trash2 size={13} />
                Clear Ledger
              </button>
            )}
          </div>
        </div>

        {apiResult && renderApiResultBanner(apiResult)}

        <div className="acc-send-bar">
          <div className="acc-send-summary">
            {duplicateRisk.status === 'exact' ? (
              <span className="acc-ready-pill err">
                <AlertCircle size={14} />
                Duplicate detected ({duplicateRisk.matches[0]?.accounting_id}:{' '}
                {duplicateRisk.matches[0]?.invoice_number})
              </span>
            ) : duplicateRisk.status === 'near' ? (
              <span className="acc-ready-pill warn">
                <AlertTriangle size={14} />
                Possible typo / near-duplicate ({duplicateRisk.matches[0]?.invoice_number})
              </span>
            ) : validation.valid ? (
              <span className="acc-ready-pill ok">
                <CheckCircle2 size={14} />
                Ready ({draft.partner_code} • {draft.invoice_number} •{' '}
                {formatMoney(draft.total_amount, draft.currency)})
              </span>
            ) : (
              <span className="acc-ready-pill warn">
                <AlertTriangle size={14} />
                {validation.issues.length} check(s) need review before posting
              </span>
            )}
          </div>

          <div className="acc-send-actions">
            {onSkip && !apiResult?.ok && (
              <button
                type="button"
                className="btn-outline"
                onClick={onSkip}
                disabled={submitting}
                title="Skip this invoice for now and move to the next one"
              >
                <SkipForward size={14} />
                Skip for now
              </button>
            )}
            <button type="button" className="btn-primary" onClick={handleOpenModal}>
              <Send size={15} />
              {apiResult?.ok ? 'Review & Re-post' : 'Review & Post to Ledger'}
            </button>
          </div>
        </div>

        {accountingStatus?.online && accountingStatus.invoices.length > 0 && (
          <div className="acc-ledger">
            <div className="field-label" style={{ marginBottom: 6 }}>
              Posted Invoices ({accountingStatus.invoices.length})
            </div>
            <div className="table-scroll">
              <table className="items-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Partner</th>
                    <th>Invoice #</th>
                    <th>Issue Date</th>
                    <th className="num">Lines</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {accountingStatus.invoices.map((rec) => (
                    <tr key={rec.accounting_id}>
                      <td>
                        <code>{rec.accounting_id}</code>
                      </td>
                      <td>{rec.partner_code}</td>
                      <td>{rec.invoice_number}</td>
                      <td>{rec.issue_date}</td>
                      <td className="num">{rec.line_count}</td>
                      <td className="num strong">
                        {formatMoney(rec.total_amount, rec.currency || 'JPY')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {isModalOpen && (
        <div
          className="preview-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Review and edit accounting data before posting"
          onClick={() => !submitting && setIsModalOpen(false)}
        >
          <div className="acc-modal" onClick={(e) => e.stopPropagation()}>
            <div className="preview-header">
              <div>
                <div className="acc-modal-title">Review & Edit Before Posting</div>
                <div className="accounting-sub">
                  Verify or adjust the fields below, then confirm to post to the accounting ledger.
                </div>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => !submitting && setIsModalOpen(false)}
                disabled={submitting}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            <div className="acc-modal-body">
              <div className={`acc-validation-box ${validation.valid ? 'val-ok' : 'val-warn'}`}>
                {validation.valid ? (
                  <div className="val-header">
                    <CheckCircle2 size={16} />
                    <span>All validation checks passed — ready to post.</span>
                  </div>
                ) : (
                  <div>
                    <div className="val-header">
                      <AlertTriangle size={16} />
                      <span>Please review {validation.issues.length} issue(s) before posting:</span>
                    </div>
                    <ul className="val-list">
                      {validation.issues.map((issue, i) => (
                        <li key={i}>
                          {issue === 'Partner code is required.'
                            ? `Unregistered supplier: "${extracted.vendor.originalName || extracted.vendor.name || 'Unknown'}"${extracted.vendor.taxId ? ` (${extracted.vendor.taxId})` : ''} is not in the partner master. Select a partner or click "Skip for now".`
                            : issue}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {duplicateRisk.status !== 'none' && (
                <div
                  className={`acc-validation-box ${
                    duplicateRisk.status === 'exact' ? 'val-err' : 'val-warn'
                  }`}
                >
                  <div className="val-header">
                    <AlertTriangle size={16} />
                    <span>
                      {duplicateRisk.status === 'exact'
                        ? 'Duplicate invoice detected in ledger — posting will be rejected:'
                        : 'Potential duplicate / typo warning — verify before paying:'}
                    </span>
                  </div>
                  <ul className="val-list">
                    {duplicateRisk.matches.map((m) => (
                      <li key={`${m.accounting_id}-${m.reason}`}>
                        <code>{m.accounting_id}</code> • {m.invoice_number} ({m.issue_date},{' '}
                        {formatMoney(m.total_amount, draft.currency)}) — {m.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {printedTotalDiffers && (
                <div className="acc-validation-box val-warn">
                  <div className="val-header">
                    <AlertTriangle size={16} />
                    <span>
                      Draft total ({formatMoney(draft.total_amount, draft.currency)}) differs from
                      printed invoice total (
                      {formatMoney(extracted.totalAmount, extracted.currency)}) — confirm the
                      source document before posting.
                    </span>
                  </div>
                </div>
              )}

              {apiResult && !apiResult.ok && renderApiResultBanner(apiResult)}

              <div className="acc-form-grid">
                <div className="field">
                  <div className="partner-label-row">
                    <span className="field-label">Partner</span>
                  </div>
                  {partners.length > 0 ? (
                    <select
                      className="input"
                      value={draft.partner_code}
                      onChange={(e) => setDraft({ ...draft, partner_code: e.target.value })}
                    >
                      <option value="">-- Select partner --</option>
                      {partners.map((p) => (
                        <option key={p.partner_code} value={p.partner_code}>
                          {p.partner_code} — {p.name}
                          {p.registration_no ? ` (${p.registration_no})` : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="input"
                      value={draft.partner_code}
                      placeholder="Partner code"
                      onChange={(e) => setDraft({ ...draft, partner_code: e.target.value })}
                    />
                  )}
                </div>

                <label className="field">
                  <span className="field-label">Invoice Number</span>
                  <input
                    className="input"
                    value={draft.invoice_number}
                    onChange={(e) => setDraft({ ...draft, invoice_number: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span className="field-label">Issue Date</span>
                  <input
                    className="input"
                    value={draft.issue_date}
                    placeholder="YYYY-MM-DD"
                    onChange={(e) => setDraft({ ...draft, issue_date: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span className="field-label">Due Date</span>
                  <input
                    className="input"
                    value={draft.due_date}
                    placeholder="YYYY-MM-DD"
                    onChange={(e) => setDraft({ ...draft, due_date: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span className="field-label">Currency</span>
                  <input
                    className="input"
                    value={draft.currency}
                    maxLength={3}
                    onChange={(e) =>
                      setDraft({ ...draft, currency: e.target.value.toUpperCase() })
                    }
                  />
                </label>

                <label className="field">
                  <span className="field-label">Subtotal ({draft.currency || 'JPY'})</span>
                  <input
                    type="number"
                    step={moneyStep}
                    className="input"
                    value={draft.subtotal}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        subtotal: roundMoney(Number(e.target.value) || 0),
                      })
                    }
                  />
                </label>

                <label className="field">
                  <span className="field-label">Tax Amount ({draft.currency || 'JPY'})</span>
                  <input
                    type="number"
                    step={moneyStep}
                    className="input"
                    value={draft.tax_amount}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tax_amount: roundMoney(Number(e.target.value) || 0),
                      })
                    }
                  />
                </label>

                <label className="field">
                  <span className="field-label">Total Amount ({draft.currency || 'JPY'})</span>
                  <input
                    type="number"
                    step={moneyStep}
                    className="input"
                    value={draft.total_amount}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        total_amount: roundMoney(Number(e.target.value) || 0),
                      })
                    }
                  />
                </label>
              </div>

              <div className="acc-lines-block">
                <div className="acc-lines-header">
                  <span className="field-label">Line Items ({draft.lines.length})</span>
                  <div className="acc-lines-header-btns">
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => setDraft((prev) => recalculateAccountingTotals(prev))}
                    >
                      <Calculator size={13} />
                      Recalculate Totals
                    </button>
                    <button type="button" className="btn-outline" onClick={addLine}>
                      <Plus size={13} />
                      Add Line
                    </button>
                  </div>
                </div>

                <div className="table-scroll">
                  <table className="items-table">
                    <thead>
                      <tr>
                        <th>Description</th>
                        <th>Unit</th>
                        <th className="num">Qty</th>
                        <th className="num">Unit Price</th>
                        <th>Tax</th>
                        <th className="num">Amount ({draft.currency || 'JPY'})</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {draft.lines.map((line, idx) => (
                        <tr key={idx}>
                          <td>
                            <input
                              className="input compact-input"
                              value={line.description}
                              onChange={(e) => updateLine(idx, { description: e.target.value })}
                            />
                          </td>
                          <td>
                            <input
                              className="input compact-input"
                              style={{ width: 72 }}
                              value={line.unit}
                              onChange={(e) => updateLine(idx, { unit: e.target.value })}
                            />
                          </td>
                          <td className="num">
                            <input
                              type="number"
                              step={moneyStep}
                              className="input compact-input num"
                              style={{ width: 68 }}
                              value={line.quantity ?? ''}
                              onChange={(e) =>
                                updateLine(idx, {
                                  quantity:
                                    e.target.value === '' ? null : Number(e.target.value) || 0,
                                })
                              }
                            />
                          </td>
                          <td className="num">
                            <input
                              type="number"
                              step={moneyStep}
                              className="input compact-input num"
                              style={{ width: 96 }}
                              value={line.unit_price ?? ''}
                              onChange={(e) =>
                                updateLine(idx, {
                                  unit_price:
                                    e.target.value === ''
                                      ? null
                                      : roundMoney(Number(e.target.value) || 0),
                                })
                              }
                            />
                          </td>
                          <td>
                            <select
                              className="input compact-input"
                              value={line.tax_code}
                              onChange={(e) => updateLine(idx, { tax_code: e.target.value })}
                            >
                              <option value="T10">T10 (10%)</option>
                              <option value="T08">T08 (8%)</option>
                            </select>
                          </td>
                          <td className="num">
                            <input
                              type="number"
                              step={moneyStep}
                              className="input compact-input num"
                              style={{ width: 105 }}
                              value={line.amount}
                              onChange={(e) =>
                                updateLine(idx, {
                                  amount: roundMoney(Number(e.target.value) || 0),
                                })
                              }
                            />
                          </td>
                          <td>
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => removeLine(idx)}
                              disabled={draft.lines.length <= 1}
                              title="Remove line"
                              aria-label={`Remove line ${idx + 1}`}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="acc-modal-footer">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setIsModalOpen(false)}
                disabled={submitting}
              >
                Cancel
              </button>
              {onSkip && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setIsModalOpen(false);
                    onSkip();
                  }}
                  disabled={submitting}
                  title="Skip this invoice for now and move to the next one"
                >
                  <SkipForward size={15} />
                  Skip for now
                </button>
              )}
              {hasAmountMismatch && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleAcknowledgeAndSubmit}
                  disabled={submitting}
                  title="Acknowledge line-item rounding difference and submit recalculated totals"
                >
                  <CheckCircle2 size={15} />
                  Acknowledge &amp; Submit (
                  {formatMoney(recalculatedDraft.total_amount, draft.currency)})
                </button>
              )}
              <button
                type="button"
                className="btn-primary"
                onClick={handleConfirmSend}
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <Loader2 size={15} className="spin" />
                    Posting invoice...
                  </>
                ) : (
                  <>
                    <Send size={15} />
                    Confirm & Post
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
