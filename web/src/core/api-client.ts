import { signal } from '@angular/core';
import { PendingLedger } from './pending-ledger';

const revision = signal(0);
const requests = new PendingLedger(() => revision.update((n) => n + 1));
export function requestPending(path?: string, method: 'GET' | 'POST' = 'GET') {
  revision();
  return requests.count(path === undefined ? undefined : method + ' ' + path.split('?')[0]) > 0;
}
/** Binary downloads also participate in the scoped indicator through their last byte. */
export function beginRequest(path: string, method: 'GET' | 'POST') {
  return requests.begin(method + ' ' + path.split('?')[0]);
}
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
let requestContext: string | null = null,
  requestOrganization: string | null = null;
export function setRequestScope(context: string | null, organization: string | null) {
  if (requestContext !== context || requestOrganization !== organization) requests.reset();
  requestContext = context;
  requestOrganization = organization;
}
export function currentRequestContext() {
  return requestContext;
}
export async function api(url: string, body?: any, key?: string) {
  const context = requestContext,
    organization = requestOrganization;
  const method = body === undefined ? 'GET' : 'POST';
  const finish = beginRequest(url, method);
  try {
    let r: Response;
    try {
      r = await fetch('/api/' + url, {
        method,
        cache: 'no-store',
        headers: {
          ...(context ? { 'X-Midaan-Context': context } : {}),
          ...(organization ? { 'X-Midaan-Organization': organization } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new ApiError('ارتباط با سرور حجره برقرار نیست. وضعیت شبکهٔ داخلی را بررسی کنید.', 0);
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok)
      throw new ApiError(
        Array.isArray(data.message) ? data.message.join('، ') : data.message || 'عملیات انجام نشد.',
        r.status,
      );
    return data;
  } finally {
    finish();
  }
}
