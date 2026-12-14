import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
} from 'lucide-react';
import type { AccountingPartner, AccountingRegisteredRecord, InvoiceAnalysisResponse } from '../types/invoice.ts';
import { buildAccountingPayload, formatMoney } from '../utils/format.ts';

export interface SummaryBatchItem {
  id: string;
  file: File;
  status: 'queued' | 'extracting' | 'ready' | 'needs_review' | 'posted' | 'error';
  skipped?: boolean;
  result?: InvoiceAnalysisResponse;
  postedRecord?: AccountingRegisteredRecord;
  error?: string;
}

interface BatchSummaryProps {
  items: SummaryBatchItem[];
  partners: AccountingPartner[];
  onOpenItem: (id: string) => void;
  onOpenLedger: () => void;
  onExportCsv: () => void;
}

export function BatchSummary({
  items,
  partners,
  onOpenItem,
  onOpenLedger,
  onExportCsv,
}: BatchSummaryProps) {
  const postedItems = items.filter((i) => i.status === 'posted');
  const skippedItems = items.filter((i) => i.skipped && i.status !== 'posted');
  const pendingReviewItems = items.filter(
    (i) => i.status === 'needs_review' && !i.skipped
  );
  const readyItems = items.filter((i) => i.status === 'ready');
  const errorItems = items.filter((i) => i.status === 'error');
  const queuedItems = items.filter((i) => i.status === 'queued' || i.status === 'extracting');

  const allDone =
    items.length > 0 &&
    items.every((i) => i.status === 'posted' || Boolean(i.skipped));

  const totalPostedAmount = postedItems.reduce(
    (sum, i) => sum + (i.postedRecord?.total_amount ?? 0),
    0
  );

  return (
    <div className="structured-view">
      <div className={`accounting-status-box ${allDone ? 'acc-ok' : 'val-warn'}`}>
        {allDone ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
        <div className="accounting-status-content">
          <div className="acc-title">
            {allDone
              ? `Batch Complete — All ${items.length} invoice(s) handled`
              : `Batch Summary (${postedItems.length} of ${items.length} posted)`}
          </div>
          <div className="acc-detail">
            {postedItems.length} posted to accounting ledger (
            <strong>{formatMoney(totalPostedAmount, 'JPY')}</strong>)
            {skippedItems.length > 0 ? ` • ${skippedItems.length} skipped for follow-up` : ''}
            {pendingReviewItems.length > 0 ? ` • ${pendingReviewItems.length} awaiting review` : ''}
            {readyItems.length > 0 ? ` • ${readyItems.length} ready to post` : ''}
            {queuedItems.length > 0 ? ` • ${queuedItems.length} queued` : ''}
            {errorItems.length > 0 ? ` • ${errorItems.length} failed` : ''}
          </div>
        </div>
      </div>

      <div className="summary-metrics-grid">
        <div className="summary-metric-card">
          <div className="meta-label">Total Invoices</div>
          <div className="summary-metric-value">{items.length}</div>
        </div>
        <div className="summary-metric-card">
          <div className="meta-label">Posted to Ledger</div>
          <div className="summary-metric-value metric-ok">{postedItems.length}</div>
        </div>
        <div className="summary-metric-card">
          <div className="meta-label">Posted Total</div>
          <div className="summary-metric-value">{formatMoney(totalPostedAmount, 'JPY')}</div>
        </div>
        <div className="summary-metric-card">
          <div className="meta-label">Skipped / Held</div>
          <div className="summary-metric-value metric-warn">
            {skippedItems.length + pendingReviewItems.length + errorItems.length}
          </div>
        </div>
      </div>

      <div className="detail-card">
        <div className="accounting-header" style={{ marginBottom: 12 }}>
          <div className="detail-card-header" style={{ marginBottom: 0 }}>
            <span>Invoice Results ({items.length})</span>
          </div>
          <div className="accounting-header-actions">
            <button type="button" className="btn-outline" onClick={onExportCsv}>
              <FileSpreadsheet size={14} />
              Export CSV
            </button>
            <button type="button" className="btn-primary" onClick={onOpenLedger}>
              <BookOpen size={14} />
              View Ledger ({postedItems.length})
            </button>
          </div>
        </div>

        <div className="table-scroll">
          <table className="items-table">
            <thead>
              <tr>
                <th>#</th>
                <th>File</th>
                <th>Supplier</th>
                <th>Invoice #</th>
                <th className="num">Total</th>
                <th>Outcome</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((item, idx) => {
                const ext = item.result?.extracted;
                const payload = ext
                  ? item.result?.verification?.suggestedPayload ?? buildAccountingPayload(ext, partners)
                  : null;
                const currency = item.postedRecord?.currency || payload?.currency || 'JPY';
                const total =
                  item.postedRecord?.total_amount ?? payload?.total_amount ?? ext?.totalAmount ?? null;
                const partnerLabel =
                  item.postedRecord?.partner_code ||
                  payload?.partner_code ||
                  ext?.vendor.originalName ||
                  ext?.vendor.name ||
                  '—';
                const invoiceNum =
                  item.postedRecord?.invoice_number || payload?.invoice_number || '—';

                const reasonText =
                  item.error ||
                  item.result?.verification?.reviewReasons?.[0] ||
                  (item.skipped ? 'Skipped by reviewer' : '');

                return (
                  <tr key={item.id}>
                    <td>{idx + 1}</td>
                    <td>
                      <strong>{item.file.name}</strong>
                    </td>
                    <td>{partnerLabel}</td>
                    <td>{invoiceNum}</td>
                    <td className="num strong">{formatMoney(total, currency)}</td>
                    <td>
                      {item.status === 'posted' ? (
                        <span className="batch-badge badge-posted">
                          <CheckCircle2 size={11} /> {item.postedRecord?.accounting_id || 'Posted'}
                        </span>
                      ) : item.skipped ? (
                        <span className="batch-badge badge-warn" title={reasonText}>
                          <AlertTriangle size={11} /> Skipped
                          {reasonText ? ` — ${reasonText}` : ''}
                        </span>
                      ) : item.status === 'needs_review' ? (
                        <span className="batch-badge badge-warn" title={reasonText}>
                          <AlertTriangle size={11} /> Review
                        </span>
                      ) : item.status === 'ready' ? (
                        <span className="batch-badge badge-ok">Ready</span>
                      ) : item.status === 'error' ? (
                        <span className="batch-badge badge-err" title={item.error}>
                          <AlertCircle size={11} /> Error
                        </span>
                      ) : (
                        <span className="batch-badge badge-muted">Queued</span>
                      )}
                    </td>
                    <td className="num">
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => onOpenItem(item.id)}
                      >
                        <Eye size={13} />
                        Open
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
