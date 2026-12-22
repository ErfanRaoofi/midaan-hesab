import { ConflictException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { fail } from '../shared/core.js';

const tries = new Map<string, { count: number; until: number }>();
export function limit(k: string) {
  const now = Date.now();
  if (tries.size > 1000) for (const [x, v] of tries) if (v.until < now) tries.delete(x);
  const prior = tries.get(k);
  const v = prior && prior.until > now ? prior : { count: 0, until: now + 60_000 };
  if (v.count >= 12) throw new HttpException('درخواست ورود زیاد است. یک دقیقه صبر کنید.', 429);
  v.count++;
  tries.set(k, v);
}
export function safeError(e: any): never {
  if (e instanceof HttpException) throw e;
  if (e?.code === '23505') throw new ConflictException('این رکورد یا شیفت قبلاً ثبت شده است.');
  if (['23503', '23514', '22007', '22008'].includes(e?.code))
    fail('مقدار یا مرجع یکی از فیلدها نامعتبر است.');
  if (['40001', '40P01'].includes(e?.code))
    throw new ConflictException('تداخل ثبت؛ با همان فرم دوباره تلاش کنید.');
  console.error('operation failed', e?.code ?? e?.name);
  throw new ServiceUnavailableException(
    'ثبت انجام نشد یا نتیجه نامشخص است. فرم را نبندید؛ دوباره تلاش کنید.',
  );
}
