import { idbGet, idbSet } from './idbStorage';
import type { QuotationActivityLog, User } from '../types';

const ACTIVITY_LOG_KEY = 'quotation_activity_logs';
const MAX_LOGS = 500;

export async function logQuotationActivity(
  user: User | null | undefined,
  entry: Omit<QuotationActivityLog, 'id' | 'timestamp' | 'userName' | 'userRole'>
): Promise<QuotationActivityLog> {
  const logEntry: QuotationActivityLog = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    userName: user?.name || 'System',
    userRole: user?.role || 'Viewer',
    ...entry
  };

  try {
    const existing = (await idbGet<QuotationActivityLog[]>(ACTIVITY_LOG_KEY)) || [];
    const updated = [logEntry, ...existing].slice(0, MAX_LOGS);
    await idbSet(ACTIVITY_LOG_KEY, updated);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('quotation_activity_logged', { detail: logEntry }));
    }
  } catch (e) {
    console.warn('Could not persist quotation activity log:', e);
  }

  return logEntry;
}

export async function getQuotationActivityLogs(quotationId?: number | null): Promise<QuotationActivityLog[]> {
  try {
    const all = (await idbGet<QuotationActivityLog[]>(ACTIVITY_LOG_KEY)) || [];
    if (quotationId !== undefined && quotationId !== null && quotationId > 0) {
      return all.filter(l => l.quotationId === quotationId);
    }
    return all;
  } catch {
    return [];
  }
}

export async function clearQuotationActivityLogs(): Promise<void> {
  await idbSet(ACTIVITY_LOG_KEY, []);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('quotation_activity_logged'));
  }
}
