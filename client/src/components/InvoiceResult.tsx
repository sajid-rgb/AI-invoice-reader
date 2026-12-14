import { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  User,
} from 'lucide-react';
import type {
  AccountingApiResult,
  AccountingRegisteredRecord,
  AccountingStatus,
  InvoiceAnalysisResponse,
  InvoiceParty,
} from '../types/invoice.ts';
import {
  computeVerifiedConfidence,
  formatMoney,
} from '../utils/format.ts';
import { AccountingPanel } from './AccountingPanel.tsx';

interface InvoiceResultProps {
  result: InvoiceAnalysisResponse;
  accountingStatus: AccountingStatus | null;
  onAccountingUpdated: () => void;
  onPosted?: (record: AccountingRegisteredRecord) => void;
  onDuplicateError?: (result: AccountingApiResult) => void;
  onSkip?: () => void;
}

function PartyCard({
  title,
  icon,
  party,
}: {
  title: string;
  icon: 'vendor' | 'customer';
  party: InvoiceParty;
}) {
  const Icon = icon === 'vendor' ? Building2 : User;
  return (
    <div className="detail-card">
      <div className="detail-card-header">
        <Icon size={15} />
        <span>{title}</span>
      </div>
      <div className="party-name">{party.name || 'Not specified'}</div>
      {party.originalName && party.originalName !== party.name && (
        <div className="party-line muted">Original: {party.originalName}</div>
      )}
      {party.address && <div className="party-line">{party.address}</div>}
      {party.email && <div className="party-line">{party.email}</div>}
      {party.phone && <div className="party-line">{party.phone}</div>}
      {party.taxId && <div className="party-line muted">Tax ID: {party.taxId}</div>}
    </div>
  );
}

export function InvoiceResult({
  result,
  accountingStatus,
  onAccountingUpdated,
  onPosted,
  onDuplicateError,
  onSkip,
}: InvoiceResultProps) {
  const [activeTab, setActiveTab] = useState<'formatted' | 'json'>('formatted');
  const [copied, setCopied] = useState(false);

  const { extracted, rawJson } = result;
  const confidence = computeVerifiedConfidence(extracted);
  const tierLabel =
    confidence.tier === 'high'
      ? 'High confidence'
      : confidence.tier === 'medium'
        ? 'Medium — review recommended'
        : 'Low — manual check required';
  const formattedJson = (() => {
    try {
      return JSON.stringify(JSON.parse(rawJson), null, 2);
    } catch {
      return rawJson;
    }
  })();

  const handleCopyJson = async () => {
    await navigator.clipboard.writeText(formattedJson);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="result-container">
      <div className="result-toolbar">
        <div className="tabs">
          <button
            type="button"
            className={`tab ${activeTab === 'formatted' ? 'tab-active' : ''}`}
            onClick={() => setActiveTab('formatted')}
          >
            Structured Output
          </button>
          <button
            type="button"
            className={`tab ${activeTab === 'json' ? 'tab-active' : ''}`}
            onClick={() => setActiveTab('json')}
          >
            Raw JSON
          </button>
        </div>

        <div className="result-actions">
          <button type="button" className="btn-outline" onClick={handleCopyJson}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? 'Copied' : 'Copy JSON'}
          </button>
        </div>
      </div>

      {activeTab === 'json' ? (
        <pre className="json-viewer">{formattedJson}</pre>
      ) : (
        <div className="structured-view">
          <div className="summary-banner">
            <div className="summary-badge">
              Extracted
              {extracted.detectedLanguage ? ` • ${extracted.detectedLanguage}` : ''}
              {typeof result.durationMs === 'number'
                ? ` • ${(result.durationMs / 1000).toFixed(2)}s`
                : ''}
            </div>
            <p className="summary-text">{extracted.summary}</p>
          </div>

          <div className={`confidence-meter tier-${confidence.tier}`}>
            <div className="confidence-meter-top">
              <div className="confidence-meter-title">
                <span>Confidence Score:</span>
                <strong>{confidence.score}%</strong>
                <span className={`confidence-pill pill-${confidence.tier}`}>{tierLabel}</span>
              </div>
              <div className="confidence-raw">Initial extraction score: {confidence.modelScore}%</div>
            </div>
            <div className="confidence-bar-track" aria-hidden="true">
              <div
                className={`confidence-bar-fill fill-${confidence.tier}`}
                style={{ width: `${confidence.score}%` }}
              />
            </div>
            {confidence.reasons.length > 0 && (
              <div className="confidence-reasons">
                Verification adjustments: {confidence.reasons.join(' • ')}
              </div>
            )}
          </div>

          {extracted.confidenceNotes && (
            <div className="confidence-alert">
              <AlertTriangle size={16} />
              <div>
                <strong>Review note:</strong> {extracted.confidenceNotes}
              </div>
            </div>
          )}

          <div className="meta-grid">
            <div className="meta-item">
              <span className="meta-label">Invoice #</span>
              <span className="meta-value">{extracted.invoiceNumber || '—'}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">PO Number</span>
              <span className="meta-value">{extracted.purchaseOrderNumber || '—'}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">Issue Date</span>
              <span className="meta-value">{extracted.issueDate || '—'}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">Due Date</span>
              <span className="meta-value">{extracted.dueDate || '—'}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">Payment Terms</span>
              <span className="meta-value">{extracted.paymentTerms || '—'}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">Total Amount</span>
              <span className="meta-value highlight">
                {formatMoney(extracted.totalAmount, extracted.currency)}
              </span>
            </div>
          </div>

          <div className="parties-grid">
            <PartyCard title="Vendor / Seller" icon="vendor" party={extracted.vendor} />
            <PartyCard title="Customer / Bill To" icon="customer" party={extracted.customer} />
          </div>

          <div className="detail-card">
            <div className="detail-card-header">
              <span>Line Items ({extracted.lineItems.length})</span>
            </div>
            {extracted.lineItems.length === 0 ? (
              <div className="empty-items">No line items detected on this invoice.</div>
            ) : (
              <div className="table-scroll">
                <table className="items-table">
                  <thead>
                    <tr>
                      <th>Description</th>
                      <th>Unit</th>
                      <th>Tax</th>
                      <th className="num">Qty</th>
                      <th className="num">Unit Price</th>
                      <th className="num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {extracted.lineItems.map((item, index) => (
                      <tr key={`${item.description}-${index}`}>
                        <td>{item.description}</td>
                        <td>{item.unit || '—'}</td>
                        <td>{item.taxCode || '—'}</td>
                        <td className="num">{item.quantity ?? '—'}</td>
                        <td className="num">{formatMoney(item.unitPrice, extracted.currency)}</td>
                        <td className="num strong">{formatMoney(item.amount, extracted.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="totals-and-notes">
            <div className="detail-card notes-card">
              <div className="detail-card-header">
                <span>Payment & Notes</span>
              </div>
              <div className="party-line">
                <strong>Method:</strong> {extracted.paymentMethod || '—'}
              </div>
              <div className="party-line">
                <strong>Currency:</strong> {extracted.currency || '—'}
              </div>
              <div className="party-line notes-body">{extracted.notes || 'No extra notes.'}</div>
            </div>

            <div className="detail-card totals-card">
              <div className="total-row">
                <span>Subtotal</span>
                <span>{formatMoney(extracted.subtotal, extracted.currency)}</span>
              </div>
              <div className="total-row">
                <span>Discount</span>
                <span>{formatMoney(extracted.discountAmount, extracted.currency)}</span>
              </div>
              <div className="total-row">
                <span>Tax</span>
                <span>{formatMoney(extracted.taxAmount, extracted.currency)}</span>
              </div>
              <div className="total-row grand-total">
                <span>Total</span>
                <span>{formatMoney(extracted.totalAmount, extracted.currency)}</span>
              </div>
              {extracted.amountPaid !== null && (
                <div className="total-row">
                  <span>Amount Paid</span>
                  <span>{formatMoney(extracted.amountPaid, extracted.currency)}</span>
                </div>
              )}
              {extracted.balanceDue !== null && (
                <div className="total-row">
                  <span>Balance Due</span>
                  <span>{formatMoney(extracted.balanceDue, extracted.currency)}</span>
                </div>
              )}
            </div>
          </div>

          <AccountingPanel
            extracted={extracted}
            accountingStatus={accountingStatus}
            onStatusUpdated={onAccountingUpdated}
            onPosted={onPosted}
            onDuplicateError={onDuplicateError}
            onSkip={onSkip}
          />
        </div>
      )}
    </div>
  );
}
