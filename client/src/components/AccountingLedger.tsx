import { useState } from 'react';
import { BookOpen, Building2, RefreshCw, Trash2 } from 'lucide-react';
import type { AccountingStatus } from '../types/invoice.ts';
import { formatMoney } from '../utils/format.ts';

interface AccountingLedgerProps {
  accountingStatus: AccountingStatus | null;
  onStatusUpdated: () => void;
}

export function AccountingLedger({ accountingStatus, onStatusUpdated }: AccountingLedgerProps) {
  const [clearing, setClearing] = useState(false);

  const invoices = accountingStatus?.invoices ?? [];
  const partners = accountingStatus?.partners ?? [];

  const handleClearLedger = async () => {
    setClearing(true);
    try {
      await fetch('/api/accounting/invoices', { method: 'DELETE' });
      onStatusUpdated();
    } finally {
      setClearing(false);
    }
  };

  if (!accountingStatus?.online) {
    return (
      <div className="empty-state">
        <BookOpen size={38} className="muted-icon" />
        <h3>Accounting service offline</h3>
        <p>Start the accounting service to view posted invoices and partners.</p>
      </div>
    );
  }

  return (
    <div className="structured-view">
      <div className="detail-card accounting-card">
        <div className="accounting-header">
          <div>
            <div className="detail-card-header" style={{ marginBottom: 2 }}>
              <BookOpen size={15} />
              <span>Posted Invoices ({invoices.length})</span>
            </div>
            <div className="accounting-sub">Held in memory by the accounting API (cleared on restart)</div>
          </div>

          <div className="accounting-header-actions">
            <button type="button" className="btn-outline" onClick={onStatusUpdated}>
              <RefreshCw size={13} />
              Refresh
            </button>
            {invoices.length > 0 && (
              <button
                type="button"
                className="btn-outline"
                onClick={handleClearLedger}
                disabled={clearing}
              >
                <Trash2 size={13} />
                Clear All
              </button>
            )}
          </div>
        </div>

        {invoices.length === 0 ? (
          <div className="empty-items">No invoices posted yet.</div>
        ) : (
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
                {invoices.map((rec) => (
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
        )}
      </div>

      <div className="detail-card">
        <div className="detail-card-header">
          <Building2 size={15} />
          <span>Partners ({partners.length})</span>
        </div>

        <div className="accounting-sub" style={{ marginBottom: 10 }}>
          Read-only master from <code>GET /partners</code>. The accounting API has no endpoint to
          add suppliers; new suppliers must be onboarded in the accounting system first.
        </div>

        <div className="table-scroll">
          <table className="items-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Registration / Tax ID</th>
              </tr>
            </thead>
            <tbody>
              {partners.map((p) => (
                <tr key={p.partner_code}>
                  <td>
                    <code>{p.partner_code}</code>
                  </td>
                  <td>{p.name}</td>
                  <td>{p.registration_no || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
