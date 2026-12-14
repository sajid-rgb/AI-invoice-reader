import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FolderInput,
  Loader2,
  ScanText,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AccountingLedger } from './components/AccountingLedger.tsx';
import { BatchSummary } from './components/BatchSummary.tsx';
import { Dropzone } from './components/Dropzone.tsx';
import { InvoicePreview } from './components/InvoicePreview.tsx';
import { InvoiceResult } from './components/InvoiceResult.tsx';
import type {
  AccountingApiResult,
  AccountingRegisteredRecord,
  AccountingStatus,
  HealthStatus,
  InvoiceAnalysisResponse,
} from './types/invoice.ts';
import {
  buildAccountingPayload,
  checkDuplicateRisk,
  computeVerifiedConfidence,
  formatMoney,
  validateAccountingPayload,
} from './utils/format.ts';

type BatchStatus = 'queued' | 'extracting' | 'ready' | 'needs_review' | 'posted' | 'error';
type QueueFilter = 'all' | 'ready' | 'needs_review' | 'posted';

interface BatchItem {
  id: string;
  file: File;
  status: BatchStatus;
  skipped?: boolean;
  result?: InvoiceAnalysisResponse;
  postedRecord?: AccountingRegisteredRecord;
  error?: string;
}

interface SampleFileMeta {
  name: string;
  size: number;
  mimeType: string;
}

interface ToastMessage {
  id: number;
  tone: 'success' | 'warning';
  title: string;
  detail: string;
}

function classifyExtractedItem(
  result: InvoiceAnalysisResponse,
  accountingStatus: AccountingStatus | null
): 'ready' | 'needs_review' {
  if (result.verification) {
    return result.verification.reviewDecision === 'auto_ready' ? 'ready' : 'needs_review';
  }
  const confidence = computeVerifiedConfidence(result.extracted);
  const partners = accountingStatus?.partners ?? [];
  const invoices = accountingStatus?.invoices ?? [];
  const payload = buildAccountingPayload(result.extracted, partners);
  const validation = validateAccountingPayload(payload, partners);
  const duplicateRisk = checkDuplicateRisk(payload, invoices);
  return confidence.tier === 'high' &&
    !result.extracted.confidenceNotes?.trim() &&
    validation.valid &&
    duplicateRisk.status === 'none'
    ? 'ready'
    : 'needs_review';
}

function downloadBatchSummaryCsv(items: BatchItem[], partners: AccountingStatus['partners']) {
  const escape = (v: string | number | null | undefined) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const headers = [
    'File',
    'Status',
    'Confidence',
    'Partner Code',
    'Vendor',
    'Invoice Number',
    'Issue Date',
    'Due Date',
    'Subtotal',
    'Tax',
    'Total',
    'Accounting ID',
    'Review / Error Notes',
  ];
  const rows = items.map((item) => {
    const ext = item.result?.extracted;
    const ver = item.result?.verification;
    const payload = ext ? ver?.suggestedPayload ?? buildAccountingPayload(ext, partners) : null;
    const notes = [
      ...(ver?.reviewReasons ?? []),
      item.error || '',
    ]
      .filter(Boolean)
      .join(' | ');
    return [
      item.file.name,
      item.status,
      ver?.confidence.score ?? '',
      payload?.partner_code ?? '',
      ext?.vendor.originalName || ext?.vendor.name || '',
      payload?.invoice_number ?? '',
      payload?.issue_date ?? '',
      payload?.due_date ?? '',
      payload?.subtotal ?? '',
      payload?.tax_amount ?? '',
      payload?.total_amount ?? '',
      item.postedRecord?.accounting_id ?? '',
      notes,
    ];
  });
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `invoice-batch-summary-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [sampleFiles, setSampleFiles] = useState<SampleFileMeta[]>([]);
  const [loadingSamples, setLoadingSamples] = useState(false);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [accountingStatus, setAccountingStatus] = useState<AccountingStatus | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [autoPosting, setAutoPosting] = useState(false);
  const [autoPostEnabled, setAutoPostEnabled] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState<'extracted' | 'summary' | 'ledger'>('extracted');
  const [postedNotice, setPostedNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const accountingStatusRef = useRef<AccountingStatus | null>(null);
  accountingStatusRef.current = accountingStatus;

  const itemsRef = useRef<BatchItem[]>(items);
  itemsRef.current = items;

  const updateItemById = useCallback((itemId: string, patch: Partial<BatchItem>) => {
    const next = itemsRef.current.map((it) => (it.id === itemId ? { ...it, ...patch } : it));
    itemsRef.current = next;
    setItems(next);
  }, []);

  const showToast = useCallback((tone: ToastMessage['tone'], title: string, detail: string) => {
    setToast({ id: Date.now(), tone, title, detail });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const refreshAccountingStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/accounting/status');
      const data = (await res.json()) as AccountingStatus;
      setAccountingStatus(data);
      accountingStatusRef.current = data;
      return data;
    } catch {
      const offline: AccountingStatus = {
        online: false,
        registeredCount: 0,
        partners: [],
        invoices: [],
      };
      setAccountingStatus(offline);
      accountingStatusRef.current = offline;
      return offline;
    }
  }, []);

  useEffect(() => {
    fetch('/api/health')
      .then((res) => res.json())
      .then((data: HealthStatus) => setHealth(data))
      .catch(() => setHealth({ ok: false, hasServerKey: false }));
    fetch('/api/sample-invoices')
      .then((res) => res.json())
      .then((data: { files?: SampleFileMeta[] }) => setSampleFiles(data.files ?? []))
      .catch(() => setSampleFiles([]));
    void refreshAccountingStatus();
  }, [refreshAccountingStatus]);

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedId) ?? items[0] ?? null,
    [items, selectedId]
  );

  const selectedIndex = useMemo(
    () => (selectedItem ? items.findIndex((item) => item.id === selectedItem.id) : -1),
    [items, selectedItem]
  );

  const selectItemById = useCallback(
    (id: string) => {
      setSelectedId(id);
      setPostedNotice(null);
      setWorkspaceTab('extracted');
      const target = items.find((it) => it.id === id);
      if (target && queueFilter !== 'all' && target.status !== queueFilter) {
        setQueueFilter('all');
      }
    },
    [items, queueFilter]
  );

  const advanceToNextAfter = useCallback(
    (updatedItems: BatchItem[], currentId: string): BatchItem | undefined => {
      const currentIdx = updatedItems.findIndex((it) => it.id === currentId);
      const ordered =
        currentIdx >= 0
          ? [...updatedItems.slice(currentIdx + 1), ...updatedItems.slice(0, currentIdx)]
          : updatedItems;
      const nextItem = ordered.find((it) => it.status !== 'posted' && !it.skipped);
      if (nextItem) {
        setSelectedId(nextItem.id);
        if (queueFilter !== 'all' && nextItem.status !== queueFilter) {
          setQueueFilter('all');
        }
        setWorkspaceTab('extracted');
      } else if (
        updatedItems.length > 0 &&
        updatedItems.every((it) => it.status === 'posted' || Boolean(it.skipped))
      ) {
        setWorkspaceTab('summary');
      }
      return nextItem;
    },
    [queueFilter]
  );

  const visibleQueueItems = useMemo(() => {
    if (queueFilter === 'all') return items;
    return items.filter((item) => item.status === queueFilter);
  }, [items, queueFilter]);

  const handleFilesSelected = (files: File[]) => {
    const existingNames = new Set(items.map((i) => `${i.file.name}:${i.file.size}`));
    const uniqueFiles = files.filter((f) => !existingNames.has(`${f.name}:${f.size}`));
    const toAdd = uniqueFiles.length > 0 ? uniqueFiles : files;
    const newItems: BatchItem[] = toAdd.map((file, idx) => ({
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      status: 'queued',
    }));
    setItems((prev) => [...prev, ...newItems]);
    setSelectedId((prev) => prev ?? newItems[0]?.id ?? null);
    setQueueFilter('all');
    setWorkspaceTab('extracted');
  };

  const handleLoadSampleInvoices = async () => {
    if (sampleFiles.length === 0 || loadingSamples) return;
    setLoadingSamples(true);
    try {
      const loaded = await Promise.all(
        sampleFiles.map(async (meta) => {
          const res = await fetch(`/api/sample-invoices/${encodeURIComponent(meta.name)}`);
          const blob = await res.blob();
          return new File([blob], meta.name, { type: meta.mimeType });
        })
      );
      handleFilesSelected(loaded);
    } finally {
      setLoadingSamples(false);
    }
  };

  const removeItem = (id: string) => {
    setItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const clearQueue = () => {
    setItems([]);
    setSelectedId(null);
    setQueueFilter('all');
    setPostedNotice(null);
  };

  const postVerifiedItem = async (
    itemId: string,
    analysis: InvoiceAnalysisResponse,
    latestStatus: AccountingStatus | null
  ): Promise<boolean> => {
    const partners = latestStatus?.partners ?? [];
    const invoices = latestStatus?.invoices ?? [];
    const payload =
      analysis.verification?.suggestedPayload ?? buildAccountingPayload(analysis.extracted, partners);
    const validation = validateAccountingPayload(payload, partners);
    const duplicateRisk = checkDuplicateRisk(payload, invoices);

    if (!validation.valid || duplicateRisk.status !== 'none') {
      updateItemById(itemId, { status: 'needs_review' });
      return false;
    }

    try {
      const res = await fetch('/api/accounting/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as AccountingApiResult;
      if (data.ok && data.response?.data) {
        const record = data.response.data;
        updateItemById(itemId, { status: 'posted', skipped: false, postedRecord: record, error: undefined });
        await refreshAccountingStatus();
        return true;
      }
      updateItemById(itemId, {
        status: 'needs_review',
        error: data.response?.error?.message || 'Accounting API rejected auto-post',
      });
      return false;
    } catch {
      return false;
    }
  };

  const handleAnalyzePending = async () => {
    const targets = items.filter((item) => item.status === 'queued' || item.status === 'error');
    if (targets.length === 0) return;

    setBatchRunning(true);
    setWorkspaceTab('extracted');

    // Concurrency of 2 prevents rate-limit bursts while keeping batch runs fast.
    // The server also throttles all Gemini calls through one shared gate.
    const queue = [...targets];
    const workerCount = Math.min(2, queue.length);
    // When Gemini is overloaded (HTTP 503/429), put the invoice back at the end of the queue
    // and try again later instead of failing the batch. Bounded so a real outage still ends.
    const MAX_REQUEUES = 2;
    const REQUEUE_DELAY_MS = 15_000;
    const requeues = new Map<string, number>();

    const runWorker = async () => {
      while (queue.length > 0) {
        const current = queue.shift();
        if (!current) break;

        setItems((prev) =>
          prev.map((it) =>
            it.id === current.id ? { ...it, status: 'extracting', error: undefined } : it
          )
        );

        try {
          const formData = new FormData();
          formData.append('invoice', current.file);

          const response = await fetch('/api/analyze-invoice', {
            method: 'POST',
            body: formData,
          });
          const payload = await response.json();
          if (!response.ok) {
            throw Object.assign(
              new Error(payload?.error || `Request failed with status ${response.status}`),
              { httpStatus: response.status }
            );
          }

          const analysis = payload as InvoiceAnalysisResponse;
          const latestStatus = await refreshAccountingStatus();
          const nextStatus = classifyExtractedItem(analysis, latestStatus);

          updateItemById(current.id, { status: nextStatus, result: analysis });

          if (autoPostEnabled && nextStatus === 'ready' && latestStatus?.online) {
            await postVerifiedItem(current.id, analysis, latestStatus);
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Failed to analyze invoice.';
          const httpStatus = (err as { httpStatus?: number }).httpStatus;
          const attempts = requeues.get(current.id) ?? 0;
          if ((httpStatus === 503 || httpStatus === 429) && attempts < MAX_REQUEUES) {
            requeues.set(current.id, attempts + 1);
            updateItemById(current.id, {
              status: 'queued',
              error: `Gemini is busy. Retrying automatically in ${REQUEUE_DELAY_MS / 1000}s (attempt ${attempts + 2} of ${MAX_REQUEUES + 1}).`,
            });
            await new Promise((resolve) => setTimeout(resolve, REQUEUE_DELAY_MS));
            queue.push(current);
            continue;
          }
          updateItemById(current.id, { status: 'error', error: message });
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    setBatchRunning(false);
    const latestItems = itemsRef.current;
    if (
      latestItems.length > 0 &&
      latestItems.every((it) => it.status === 'posted' || Boolean(it.skipped))
    ) {
      setWorkspaceTab('summary');
      showToast(
        'success',
        'Batch Complete',
        `All ${latestItems.length} invoice(s) handled.`
      );
    }
  };

  const handlePostAllReady = async () => {
    const readyItems = items.filter((item) => item.status === 'ready' && item.result);
    if (readyItems.length === 0) return;

    setAutoPosting(true);
    let latestStatus: AccountingStatus | null = await refreshAccountingStatus();
    for (const item of readyItems) {
      if (!item.result) continue;
      await postVerifiedItem(item.id, item.result, latestStatus);
      latestStatus = accountingStatusRef.current;
    }
    setAutoPosting(false);
    const latestItems = itemsRef.current;
    if (
      latestItems.length > 0 &&
      latestItems.every((it) => it.status === 'posted' || Boolean(it.skipped))
    ) {
      setWorkspaceTab('summary');
      showToast(
        'success',
        'All Invoices Posted',
        `Finished processing all ${latestItems.length} invoice(s).`
      );
    }
  };

  const missingServerKey = health !== null && !health.hasServerKey;
  const queuedCount = items.filter((i) => i.status === 'queued' || i.status === 'error').length;
  const readyCount = items.filter((i) => i.status === 'ready').length;
  const reviewCount = items.filter((i) => i.status === 'needs_review').length;
  const postedCount = items.filter((i) => i.status === 'posted').length;
  const processedCount = items.filter(
    (i) => i.status === 'ready' || i.status === 'needs_review' || i.status === 'posted'
  ).length;

  const statusBadge = (item: BatchItem) => {
    switch (item.status) {
      case 'queued':
        return <span className="batch-badge badge-muted">Queued</span>;
      case 'extracting':
        return (
          <span className="batch-badge badge-info">
            <Loader2 size={11} className="spin" /> Extracting
          </span>
        );
      case 'ready':
        return (
          <span className="batch-badge badge-ok">
            <CheckCircle2 size={11} /> Ready ({item.result?.verification?.confidence.score ?? 100}%)
          </span>
        );
      case 'needs_review':
        return (
          <span className="batch-badge badge-warn">
            <AlertTriangle size={11} /> {item.skipped ? 'Skipped' : 'Review'}
          </span>
        );
      case 'posted':
        return (
          <span className="batch-badge badge-posted">
            <CheckCircle2 size={11} /> {item.postedRecord?.accounting_id || 'Posted'}
          </span>
        );
      case 'error':
        return (
          <span className="batch-badge badge-err">
            <AlertCircle size={11} /> Error
          </span>
        );
    }
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <div className="brand-icon">
            <ScanText size={22} />
          </div>
          <div>
            <h1>Invoice Reader</h1>
            <p>
              Batch-extract Japanese supplier invoices, flag discrepancies &amp; duplicates,
              and post verified entries to your accounting ledger.
            </p>
          </div>
        </div>

        <div className="status-group">
          <div className="status-pill" title="Document extraction service status">
            <span className={`status-dot ${health?.hasServerKey ? 'dot-ok' : 'dot-warn'}`} />
            {health === null
              ? 'Checking Extraction Service...'
              : health.hasServerKey
                ? 'Extraction Service ready'
                : 'Extraction Service unavailable'}
          </div>
          <div className="status-pill" title="Accounting ledger status">
            <span className={`status-dot ${accountingStatus?.online ? 'dot-ok' : 'dot-warn'}`} />
            {accountingStatus === null
              ? 'Checking Accounting Ledger...'
              : accountingStatus.online
                ? `Accounting Ledger (${accountingStatus.registeredCount})`
                : 'Accounting Ledger offline'}
          </div>
        </div>
      </header>

      <main className="main-grid">
        <section className="panel left-panel">
          <div className="panel-header-row">
            <div className="panel-title" style={{ marginBottom: 0 }}>
              1. Upload Invoices {items.length > 0 ? `(${items.length})` : ''}
            </div>
            <div className="panel-header-actions">
              {sampleFiles.length > 0 && (
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={handleLoadSampleInvoices}
                  disabled={loadingSamples || batchRunning || autoPosting}
                >
                  {loadingSamples ? (
                    <Loader2 size={13} className="spin" />
                  ) : (
                    <FolderInput size={13} />
                  )}
                  Load Samples ({sampleFiles.length})
                </button>
              )}
              {items.length > 0 && (
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={clearQueue}
                  disabled={batchRunning || autoPosting}
                >
                  <Trash2 size={13} />
                  Clear Queue
                </button>
              )}
            </div>
          </div>

          <Dropzone
            onFilesSelected={handleFilesSelected}
            disabled={batchRunning || autoPosting}
            compact={items.length > 0}
          />

          {items.length > 0 && (
            <>
              <div className="form-section">
                <label className="autopost-toggle">
                  <input
                    type="checkbox"
                    checked={autoPostEnabled}
                    onChange={(e) => setAutoPostEnabled(e.target.checked)}
                    disabled={batchRunning || autoPosting}
                  />
                  <span>
                    Auto-post verified invoices (≥85% confidence, math verified, zero duplicate
                    warnings)
                  </span>
                </label>

                <div className="batch-action-row">
                  <button
                    type="button"
                    className="btn-primary analyze-btn"
                    onClick={handleAnalyzePending}
                    disabled={queuedCount === 0 || batchRunning || autoPosting || missingServerKey}
                  >
                    {batchRunning ? (
                      <>
                        <Loader2 size={17} className="spin" />
                        Processing queue ({processedCount}/{items.length})...
                      </>
                    ) : (
                      <>
                        <Sparkles size={17} />
                        {queuedCount > 1
                          ? `Extract All (${queuedCount})`
                          : queuedCount === 1
                            ? 'Extract Invoice Data'
                            : 'All Invoices Processed'}
                      </>
                    )}
                  </button>

                  {readyCount > 0 && accountingStatus?.online && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={handlePostAllReady}
                      disabled={batchRunning || autoPosting}
                    >
                      {autoPosting ? (
                        <>
                          <Loader2 size={15} className="spin" />
                          Posting...
                        </>
                      ) : (
                        <>
                          <Send size={15} />
                          Post Verified ({readyCount})
                        </>
                      )}
                    </button>
                  )}

                  {processedCount > 0 && (
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() =>
                        downloadBatchSummaryCsv(items, accountingStatus?.partners ?? [])
                      }
                      title="Export batch summary CSV"
                    >
                      <FileSpreadsheet size={15} />
                      Batch CSV
                    </button>
                  )}
                </div>

                {items.length > 1 && (
                  <div className="batch-filter-row">
                    <button
                      type="button"
                      className={`filter-chip ${queueFilter === 'all' ? 'filter-chip-active' : ''}`}
                      onClick={() => setQueueFilter('all')}
                    >
                      All ({items.length})
                    </button>
                    <button
                      type="button"
                      className={`filter-chip ${queueFilter === 'ready' ? 'filter-chip-active' : ''}`}
                      onClick={() => setQueueFilter('ready')}
                    >
                      Ready ({readyCount})
                    </button>
                    <button
                      type="button"
                      className={`filter-chip ${queueFilter === 'needs_review' ? 'filter-chip-active' : ''}`}
                      onClick={() => setQueueFilter('needs_review')}
                    >
                      Needs Review ({reviewCount})
                    </button>
                    <button
                      type="button"
                      className={`filter-chip ${queueFilter === 'posted' ? 'filter-chip-active' : ''}`}
                      onClick={() => setQueueFilter('posted')}
                    >
                      Posted ({postedCount})
                    </button>
                  </div>
                )}

                {missingServerKey && (
                  <div className="hint-text">
                    Document extraction service is not configured on the server.
                  </div>
                )}
              </div>

              {items.length > 1 && (
                <div className="batch-queue" role="list" aria-label="Invoice batch queue">
                  {visibleQueueItems.length === 0 ? (
                    <div className="empty-items" style={{ padding: 14 }}>
                      No invoices in this filter.
                    </div>
                  ) : (
                    visibleQueueItems.map((item) => {
                      const isSelected = selectedItem?.id === item.id;
                      const total = item.result?.extracted.totalAmount ?? null;
                      const currency = item.result?.extracted.currency ?? 'JPY';
                      return (
                        <div
                          key={item.id}
                          role="listitem"
                          className={`batch-item ${isSelected ? 'batch-item-active' : ''}`}
                          onClick={() => {
                            setSelectedId(item.id);
                            setPostedNotice(null);
                            setWorkspaceTab('extracted');
                          }}
                        >
                          <div className="batch-item-main">
                            <div className="batch-item-name" title={item.file.name}>
                              {item.file.name}
                            </div>
                            <div className="batch-item-sub">
                              {item.result
                                ? `${item.result.extracted.vendor.originalName || item.result.extracted.vendor.name || 'Unknown vendor'} • ${formatMoney(total, currency)}`
                                : item.error || `${(item.file.size / 1024).toFixed(1)} KB`}
                            </div>
                          </div>
                          <div className="batch-item-right">
                            {statusBadge(item)}
                            <button
                              type="button"
                              className="icon-btn"
                              title="Remove from queue"
                              aria-label={`Remove ${item.file.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                removeItem(item.id);
                              }}
                              disabled={item.status === 'extracting'}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {selectedItem && (
                <div style={{ marginTop: 14 }}>
                  <InvoicePreview
                    file={selectedItem.file}
                    onRemove={() => removeItem(selectedItem.id)}
                  />
                </div>
              )}
            </>
          )}
        </section>

        <section className="panel right-panel">
          <div className="workspace-panel-header">
            <div className="panel-title" style={{ marginBottom: 0 }}>
              2. Workspace
            </div>
            <div className="workspace-header-controls">
              {items.length > 1 && workspaceTab === 'extracted' && selectedIndex >= 0 && (
                <div className="invoice-nav-group" aria-label="Invoice navigation">
                  <button
                    type="button"
                    className="btn-outline"
                    disabled={selectedIndex <= 0}
                    onClick={() => selectItemById(items[selectedIndex - 1].id)}
                    title="Previous invoice"
                  >
                    <ChevronLeft size={14} />
                    Previous
                  </button>
                  <span className="invoice-nav-counter">
                    {selectedIndex + 1} / {items.length}
                  </span>
                  <button
                    type="button"
                    className="btn-outline"
                    disabled={selectedIndex >= items.length - 1}
                    onClick={() => selectItemById(items[selectedIndex + 1].id)}
                    title="Next invoice"
                  >
                    Next
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
              <div className="tabs">
                <button
                  type="button"
                  className={`tab ${workspaceTab === 'extracted' ? 'tab-active' : ''}`}
                  onClick={() => setWorkspaceTab('extracted')}
                >
                  Extracted Output
                </button>
                {items.length > 0 && (
                  <button
                    type="button"
                    className={`tab ${workspaceTab === 'summary' ? 'tab-active' : ''}`}
                    onClick={() => setWorkspaceTab('summary')}
                  >
                    Summary ({postedCount}/{items.length})
                  </button>
                )}
                <button
                  type="button"
                  className={`tab ${workspaceTab === 'ledger' ? 'tab-active' : ''}`}
                  onClick={() => {
                    setWorkspaceTab('ledger');
                    void refreshAccountingStatus();
                  }}
                >
                  Ledger &amp; Partners ({accountingStatus?.registeredCount ?? 0})
                </button>
              </div>
            </div>
          </div>

          {workspaceTab === 'ledger' ? (
            <AccountingLedger
              accountingStatus={accountingStatus}
              onStatusUpdated={refreshAccountingStatus}
            />
          ) : workspaceTab === 'summary' ? (
            <BatchSummary
              items={items}
              partners={accountingStatus?.partners ?? []}
              onOpenItem={(id) => selectItemById(id)}
              onOpenLedger={() => {
                setWorkspaceTab('ledger');
                void refreshAccountingStatus();
              }}
              onExportCsv={() =>
                downloadBatchSummaryCsv(items, accountingStatus?.partners ?? [])
              }
            />
          ) : (
            <>
              {postedNotice && (
                <div className="accounting-status-box acc-ok" style={{ marginBottom: 12 }}>
                  <CheckCircle2 size={17} />
                  <div className="accounting-status-content">{postedNotice}</div>
                </div>
              )}

              {selectedItem?.error && (
                <div className="error-banner" role="alert">
                  <AlertCircle size={18} />
                  <div>{selectedItem.error}</div>
                </div>
              )}

              {selectedItem?.status === 'extracting' ? (
                <div className="empty-state">
                  <Loader2 size={34} className="spin muted-icon" />
                  <h3>Analyzing {selectedItem.file.name}...</h3>
                  <p>
                    Extracting line items, verifying math &amp; duplicates
                    into English.
                  </p>
                </div>
              ) : selectedItem?.result ? (
                <InvoiceResult
                  key={selectedItem.id}
                  result={selectedItem.result}
                  accountingStatus={accountingStatus}
                  onAccountingUpdated={refreshAccountingStatus}
                  onPosted={(record) => {
                    const updatedItems = items.map((it) =>
                      it.id === selectedItem.id
                        ? {
                            ...it,
                            status: 'posted' as const,
                            skipped: false,
                            postedRecord: record,
                            error: undefined,
                          }
                        : it
                    );
                    setItems(updatedItems);

                    const nextItem = advanceToNextAfter(updatedItems, selectedItem.id);
                    const msg = nextItem
                      ? `Posted ${selectedItem.file.name} (${record.accounting_id}) — opened next invoice: ${nextItem.file.name}`
                      : `Posted ${selectedItem.file.name} (${record.accounting_id}) — all invoices handled!`;
                    setPostedNotice(msg);
                    showToast('success', `Posted ${record.accounting_id}`, msg);
                  }}
                  onDuplicateError={(apiErr) => {
                    const dupMsg =
                      apiErr.response?.error?.message ||
                      'This invoice number is already registered for this partner.';
                    const updatedItems = items.map((it) =>
                      it.id === selectedItem.id
                        ? {
                            ...it,
                            status: 'needs_review' as const,
                            skipped: true,
                            error: `Duplicate invoice: ${dupMsg}`,
                          }
                        : it
                    );
                    setItems(updatedItems);

                    const nextItem = advanceToNextAfter(updatedItems, selectedItem.id);
                    const msg = nextItem
                      ? `${selectedItem.file.name}: ${dupMsg} Moved to next invoice: ${nextItem.file.name}`
                      : `${selectedItem.file.name}: ${dupMsg} All invoices handled — showing summary.`;
                    setPostedNotice(null);
                    showToast('warning', 'Duplicate Invoice Skipped', msg);
                  }}
                  onSkip={
                    items.length > 1
                      ? () => {
                          const updatedItems = items.map((it) =>
                            it.id === selectedItem.id
                              ? {
                                  ...it,
                                  status: 'needs_review' as const,
                                  skipped: true,
                                }
                              : it
                          );
                          setItems(updatedItems);
                          const nextItem = advanceToNextAfter(updatedItems, selectedItem.id);
                          const msg = nextItem
                            ? `Skipped ${selectedItem.file.name} for now — opened next invoice: ${nextItem.file.name}`
                            : `Skipped ${selectedItem.file.name} for now — all invoices handled.`;
                          setPostedNotice(null);
                          showToast('warning', 'Invoice Skipped for Now', msg);
                        }
                      : undefined
                  }
                />
              ) : (
                <div className="empty-state">
                  <ScanText size={38} className="muted-icon" />
                  <h3>No output yet</h3>
                  <p>
                    Drop invoices, select a folder, or click <strong>Load Samples</strong> on the
                    left, then click <strong>Extract All</strong> to parse, verify, and post to your
                    accounting ledger.
                  </p>
                </div>
              )}
            </>
          )}
        </section>
      </main>

      {toast && (
        <div
          className={`toast-banner toast-${toast.tone}`}
          role="status"
          aria-live="polite"
        >
          {toast.tone === 'warning' ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
          <div className="toast-content">
            <div className="toast-title">{toast.title}</div>
            <div className="toast-detail">{toast.detail}</div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
