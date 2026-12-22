import type { PoolClient } from 'pg';
import { choice, fail, get, id, n, prorate, string } from '../shared/core.js';

const MAX_GRAMS = 1_000_000_000_000;
const kindOptions = ['consignment', 'owned', 'partnership'] as const;
const modeOptions = ['net', 'gross_tare'] as const;
const headerKeys = [
  'waybill',
  'owner',
  'warehouse',
  'origin',
  'vehicle',
  'carrier',
  'note',
  'lines',
  'truckGrossGrams',
  'truckTareGrams',
  'declaredFreight',
];
const lineKeys = [
  'product',
  'kind',
  'weightMode',
  'grams',
  'grossGrams',
  'tareGrams',
  'cost',
  'rate',
  'note',
];
const has = (v: unknown) => v !== undefined && v !== null && v !== '';
const fa = new Intl.NumberFormat('fa-IR', { useGrouping: false });
type LotInput = {
  product: number;
  owner: number;
  warehouse: number;
  kind: (typeof kindOptions)[number];
  grams: number;
  cost: number;
  lotRef: string;
  note: string;
};
type IntakeLine = {
  product: number;
  kind: (typeof kindOptions)[number];
  mode: (typeof modeOptions)[number];
  net: number;
  gross: number | null;
  tare: number | null;
  cost: number;
  rate: number | null;
  note: string;
};

function input(v: unknown, keys: readonly string[], label: string) {
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    Object.keys(v).some((k) => !keys.includes(k))
  )
    fail(label + ' نامعتبر است.');
  return v as Record<string, unknown>;
}
function optionalText(raw: unknown, label: string, max: number) {
  if (has(raw) && typeof raw !== 'string') fail(label + ' نامعتبر است.');
  return string(raw, label, false, max);
}
function waybillText(raw: unknown) {
  const value =
    typeof raw === 'string'
      ? raw
          .normalize('NFKC')
          .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) - (d >= '۰' ? 0x06f0 : 0x0660)))
      : raw;
  return string(value, 'شمارهٔ بارنامه', true, 64);
}
function intakeLine(v: unknown, index: number): IntakeLine {
  const label = 'ردیف ' + fa.format(index + 1);
  const x = input(v, lineKeys, label);
  const product = id(x.product);
  const kind = choice(x.kind, kindOptions, 'نوع بار در ' + label);
  const mode = choice(x.weightMode, modeOptions, 'روش وزن‌گیری در ' + label);
  let net: number,
    gross: number | null = null,
    tare: number | null = null;
  if (mode === 'net') {
    if (has(x.grossGrams) || has(x.tareGrams))
      fail('برای وزن مستقیم، ناخالص یا تارا را هم وارد نکنید. ' + label);
    net = n(x.grams, 'وزن خالص در ' + label, 1, MAX_GRAMS);
  } else {
    if (has(x.grams)) fail('برای محاسبه از ناخالص و تارا، وزن خالص جداگانه وارد نکنید. ' + label);
    gross = n(x.grossGrams, 'وزن ناخالص در ' + label, 1, MAX_GRAMS);
    tare = n(x.tareGrams, 'تارای کل در ' + label, 0, MAX_GRAMS);
    if (gross <= tare) fail('وزن ناخالص باید از تارای کل بیشتر باشد. ' + label);
    net = gross - tare;
  }
  let cost = 0,
    rate: number | null = null;
  if (kind === 'owned') {
    if (has(x.cost) === has(x.rate))
      fail('برای خرید قطعی فقط بهای کل یا نرخ هر کیلو را وارد کنید. ' + label);
    if (has(x.rate)) {
      rate = n(x.rate, 'نرخ هر کیلو در ' + label, 1);
      cost = prorate(rate, net, 1000);
      if (cost < 1) fail('بهای محاسبه‌شده باید دست‌کم یک ریال باشد. ' + label);
    } else cost = n(x.cost, 'بهای کل در ' + label, 1);
  } else if (has(x.cost) || has(x.rate))
    fail('هزینهٔ خرید فقط برای بار خرید قطعی مجاز است. ' + label);
  return {
    product,
    kind,
    mode,
    net,
    gross,
    tare,
    cost,
    rate,
    note: optionalText(x.note, 'شرح ' + label, 250),
  };
}

// Must run inside the same transaction as the caller's authorization, fiscal
// day gate and idempotency claim. createLot invokes the existing atomic lot
// routine; do not make a separate connection or transaction for any line.
export async function executeIntakeManifest(
  c: PoolClient,
  actorId: number,
  body: unknown,
  createLot: (b: LotInput) => Promise<{ id: string | number }>,
  onlyConsignment = false,
) {
  const b = input(body, headerKeys, 'بارنامه');
  const waybill = waybillText(b.waybill);
  const owner = id(b.owner),
    warehouse = n(b.warehouse ?? 0, 'محل نگهداری');
  const carrier = optionalText(b.carrier, 'حمل‌کننده', 100),
    vehicle = optionalText(b.vehicle, 'خودرو', 64);
  const origin = optionalText(b.origin, 'مبدأ', 100),
    note = optionalText(b.note, 'شرح', 250);
  if (!Array.isArray(b.lines) || b.lines.length < 1 || b.lines.length > 50)
    fail('بارنامه باید یک تا ۵۰ قلم داشته باشد.');
  const lines = b.lines.map(intakeLine);
  if (onlyConsignment && lines.some((line) => line.kind !== 'consignment'))
    fail('پروندهٔ حق‌العمل‌کاری فقط قلم حق‌العمل‌کاری می‌پذیرد.');
  const gross = has(b.truckGrossGrams) ? n(b.truckGrossGrams, 'وزن کامیون پر', 1, MAX_GRAMS) : null;
  const tare = has(b.truckTareGrams) ? n(b.truckTareGrams, 'وزن کامیون خالی', 1, MAX_GRAMS) : null;
  if ((gross === null) !== (tare === null)) fail('وزن کامیون پر و خالی را با هم وارد کنید.');
  if (gross !== null && tare !== null && gross <= tare)
    fail('وزن کامیون پر باید از وزن کامیون خالی بیشتر باشد.');
  const freight = has(b.declaredFreight) ? n(b.declaredFreight, 'کرایهٔ اعلامی') : null;
  const holder = await get(
    c,
    'SELECT name FROM party WHERE id=$1 AND active',
    [owner],
    'صاحب‌بار فعال پیدا نشد.',
  );
  const place = await get(
    c,
    'SELECT name FROM warehouse WHERE id=$1',
    [warehouse],
    'محل نگهداری پیدا نشد.',
  );
  const { rows } = await c.query(
    'SELECT id::text,name FROM product WHERE active AND id=ANY($1::bigint[])',
    [[...new Set(lines.map((x) => x.product))]],
  );
  const products = new Map(rows.map((row) => [String(row.id), String(row.name)]));
  if (lines.some((line) => !products.has(String(line.product))))
    fail('یک یا چند کالای فعال پیدا نشد.');
  const h = await get(
    c,
    `INSERT INTO intake_manifest(waybill_ref,owner_id,owner_label,warehouse_id,warehouse_label,origin,vehicle,carrier,note,actor,truck_gross_g,truck_tare_g,declared_freight_rial)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id::text`,
    [
      waybill,
      owner,
      holder.name,
      warehouse,
      place.name,
      origin,
      vehicle,
      carrier,
      note,
      actorId,
      gross,
      tare,
      freight,
    ],
  );
  const lot_ids: string[] = [];
  for (const [index, line] of lines.entries()) {
    const lot = await createLot({
      product: line.product,
      owner,
      warehouse,
      kind: line.kind,
      grams: line.net,
      cost: line.cost,
      lotRef: waybill,
      note: line.note || note,
    });
    await c.query(
      `INSERT INTO intake_manifest_line(manifest_id,line_no,lot_id,product_id,product_label,kind,weight_mode,net_g,gross_g,tare_g,recorded_cost,unit_rate,note)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        h.id,
        index + 1,
        lot.id,
        line.product,
        products.get(String(line.product)),
        line.kind,
        line.mode,
        line.net,
        line.gross,
        line.tare,
        line.cost,
        line.rate,
        line.note,
      ],
    );
    lot_ids.push(String(lot.id));
  }
  return { id: String(h.id), lot_ids };
}

const headerQuery = `SELECT h.id::text,h.waybill_ref AS waybill,h.owner_id::text,h.owner_label AS owner,
 h.warehouse_id::text,h.warehouse_label AS warehouse,h.origin,h.vehicle,h.carrier,h.note,h.truck_gross_g,h.truck_tare_g,(h.truck_gross_g-h.truck_tare_g) AS truck_net_g,h.declared_freight_rial,
 h.work_day::text,h.created_at,r.line_count,r.grams
 FROM intake_manifest h CROSS JOIN LATERAL (
  SELECT count(*)::text AS line_count,COALESCE(sum(l.net_g),0)::text AS grams
  FROM intake_manifest_line l WHERE l.manifest_id=h.id
 ) r`;
export const intakeManifestDataset = {
  roles: ['warehouse', 'accountant'],
  sql: headerQuery + ' ORDER BY h.work_day DESC,h.id DESC LIMIT 500',
};
export const intakeManifestDetailQuery = headerQuery + ' WHERE h.id=$1';
export const intakeManifestLinesQuery = `SELECT line_no,lot_id::text,product_id::text,product_label AS product,
 kind,weight_mode,net_g::text AS grams,gross_g::text,tare_g::text,recorded_cost::text AS cost,unit_rate::text AS rate,note
 FROM intake_manifest_line WHERE manifest_id=$1 ORDER BY line_no`;
