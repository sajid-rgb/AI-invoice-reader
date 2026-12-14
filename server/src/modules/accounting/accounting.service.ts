import { getNetworkErrorMessage } from '../../shared/errors.ts';
import type {
  AccountingApiResult,
  AccountingInvoicePayload,
  AccountingPartner,
  AccountingRegisteredRecord,
  AccountingStatus,
} from '../../shared/types.ts';
import { requestAccountingApi } from './accounting.client.ts';

export async function getAccountingStatus(): Promise<AccountingStatus> {
  try {
    const [health, partners, invoices] = await Promise.all([
      requestAccountingApi<{ status: string; registered_invoices: number }>('/health', undefined, 3000),
      requestAccountingApi<{ partners: AccountingPartner[] }>('/partners', undefined, 3000),
      requestAccountingApi<{ invoices: AccountingRegisteredRecord[] }>('/invoices', undefined, 3000),
    ]);
    if (health.status !== 200 || !health.body?.success) {
      return { online: false, registeredCount: 0, partners: [], invoices: [] };
    }
    return {
      online: true,
      registeredCount: health.body.data?.registered_invoices ?? 0,
      partners: partners.body?.data?.partners ?? [],
      invoices: invoices.body?.data?.invoices ?? [],
    };
  } catch (err) {
    return {
      online: false,
      registeredCount: 0,
      partners: [],
      invoices: [],
      error: getNetworkErrorMessage(err),
    };
  }
}

export async function postAccountingInvoice(
  payload: AccountingInvoicePayload
): Promise<AccountingApiResult> {
  try {
    const { status, body, url } = await requestAccountingApi<AccountingRegisteredRecord>(
      '/invoices',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      10000
    );
    console.log(`[Accounting API] POST ${url} -> HTTP ${status}`);
    return {
      ok: status >= 200 && status < 300 && Boolean(body?.success),
      status,
      payload,
      response: body,
    };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      payload,
      response: null,
      networkError: `Could not reach accounting service: ${getNetworkErrorMessage(err)}`,
    };
  }
}

export async function clearAccountingInvoices() {
  const { status, body } = await requestAccountingApi<{ removed: number }>('/invoices', {
    method: 'DELETE',
  });
  return {
    status,
    payload: { ok: status === 200, status, removed: body?.data?.removed ?? 0 },
  };
}
