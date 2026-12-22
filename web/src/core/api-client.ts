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
  requestContext = context;
  requestOrganization = organization;
}
export function currentRequestContext() {
  return requestContext;
}
export async function api(url: string, body?: any, key?: string) {
  let r: Response;
  try {
    r = await fetch('/api/' + url, {
      method: body === undefined ? 'GET' : 'POST',
      cache: 'no-store',
      headers: {
        ...(requestContext ? { 'X-Midaan-Context': requestContext } : {}),
        ...(requestOrganization ? { 'X-Midaan-Organization': requestOrganization } : {}),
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
}
