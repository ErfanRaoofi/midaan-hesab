import { downloadDatabaseBackup } from '../platform/database-backup.js';
import { dashboardPlanner } from '../domain/dashboard-planner.js';
import { readPartnershipLotAssignment } from '../domain/partnership-lot.js';
import {
  readBankStatementRows,
  readBankStatementCandidates,
  readBankStatementHistory,
} from '../domain/bank-statement-matching.js';
import {
  Body,
  Controller,
  HttpCode,
  Get,
  Post,
  Param,
  Query,
  Req,
  Res,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { fail, id } from '../shared/core.js';
import { cookieOpts, hash } from '../platform/tenancy.js';
import { pool, pilot, secure, tenant } from '../platform/runtime.js';
import { allow } from '../domain/access.js';
import { execute, prepareSettlementForOwner, settlementPreviewFields } from '../domain/ops.js';
import { partyStatementQuery } from '../query/party-statement.js';
import { settlementDetailQuery, settlementDetailLinesQuery } from '../domain/settlement-preview.js';
import { storageServiceDetailQuery } from '../domain/storage-service.js';
import { intakeManifestDetailQuery, intakeManifestLinesQuery } from '../domain/intake-manifest.js';
import { fiscalActions, fiscalReview, statementParams } from '../domain/fiscal.js';
import { prepareBankReconciliation } from '../domain/bank-reconciliation.js';
import {
  datasets,
  consignmentCaseCoverageQuery,
  consignmentLotCoverageQuery,
  consignmentCaseQuery,
  consignmentCaseLotsQuery,
  consignmentCaseSalesQuery,
  consignmentLotQuery,
  consignmentLotSalesQuery,
  invoiceHeaderQuery,
  visibleInvoiceHeader,
  invoiceLinesQuery,
  journalDetailQuery,
} from '../query/datasets.js';
import { limit, safeError } from './errors.js';
@Controller('api')
export class Api {
  @Get('health') async health() {
    await pool.query('SELECT 1');
    return { status: 'ok', mode: pilot ? 'pilot' : 'standard' };
  }
  @Post('login') async login(
    @Req() r: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() b: any,
  ) {
    limit(r.ip ?? 'local');
    const result = await tenant.login(b);
    await tenant.logout(r);
    res.cookie('midaan_session', result.sid, { ...cookieOpts(secure), maxAge: 43_200_000 });
    return result.profile;
  }
  @Post('register') async register(
    @Req() r: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() b: any,
  ) {
    if (pilot) throw new ForbiddenException('در محیط عملیاتی، سازندهٔ سامانه حساب می‌سازد.');
    limit(r.ip ?? 'local');
    const result = await tenant.register(b);
    await tenant.logout(r);
    res.cookie('midaan_session', result.sid, { ...cookieOpts(secure), maxAge: 43_200_000 });
    return result.profile;
  }
  @Post('logout') async logout(@Req() r: Request, @Res({ passthrough: true }) res: Response) {
    await tenant.logout(r);
    res.clearCookie('midaan_session', cookieOpts(secure));
    return { ok: true };
  }
  @Get('me') me(@Req() r: Request) {
    return tenant.me(r);
  }
  @Get('organizations') organizations(@Req() r: Request) {
    return tenant.organizations(r);
  }
  @Post('organizations') async createOrganization(@Req() r: Request, @Body() b: any) {
    try {
      return await tenant.createOrganization(r, b);
    } catch (e) {
      safeError(e);
    }
  }
  @Get('organizations/members') members(@Req() r: Request) {
    return tenant.members(r);
  }
  @Post('organizations/members') async assign(@Req() r: Request, @Body() b: any) {
    try {
      return await tenant.assign(r, b);
    } catch (e) {
      safeError(e);
    }
  }
  @Post('owner/backup') async ownerBackup(
    @Req() r: Request,
    @Res() res: Response,
    @Body() b: unknown,
  ) {
    await downloadDatabaseBackup({
      enabled: pilot && secure,
      databaseUrl: process.env.DATABASE_URL!,
      request: r,
      response: res,
      body: b,
      authorize: (p) => tenant.authorizeBackup(r, p),
      limit: () => limit('backup:' + (r.ip ?? 'local')),
    });
  }
  @Get('owner/releases') ownerReleaseHistory(@Req() r: Request) {
    return tenant.ownerReleaseHistory(r);
  }
  @Post('owner/releases/record') @HttpCode(200) async ownerRecordRelease(@Req() r: Request, @Body() b: unknown) {
    try {
      return await tenant.ownerRecordRelease(r,b);
    } catch (e) {
      safeError(e);
    }
  }
  @Get('owner/accounts') ownerAccounts(@Req() r: Request) {
    return tenant.ownerAccounts(r);
  }
  @Post('owner/accounts') async ownerCreateAccount(@Req() r: Request, @Body() b: any) {
    try {
      return await tenant.ownerCreateAccount(r, b);
    } catch (e) {
      safeError(e);
    }
  }
  @Post('owner/accounts/:id') async ownerEditAccount(
    @Req() r: Request,
    @Param('id') target: string,
    @Body() b: any,
  ) {
    try {
      return await tenant.ownerEditAccount(r, target, b);
    } catch (e) {
      safeError(e);
    }
  }
  @Get('owner/organizations/:org') ownerDetails(@Req() r: Request, @Param('org') org: string) {
    return tenant.ownerDetails(r, org);
  }
  @Post('owner/organizations/:org') async ownerEditOrganization(
    @Req() r: Request,
    @Param('org') org: string,
    @Body() b: any,
  ) {
    try {
      return await tenant.ownerEditOrganization(r, org, b);
    } catch (e) {
      safeError(e);
    }
  }
  @Post('owner/organizations/:org/members') async ownerAssign(
    @Req() r: Request,
    @Param('org') org: string,
    @Body() b: any,
  ) {
    try {
      return await tenant.ownerAssign(r, org, b);
    } catch (e) {
      safeError(e);
    }
  }
  @Post('owner/organizations/:org/years') async ownerCreateYear(
    @Req() r: Request,
    @Param('org') org: string,
    @Body() b: any,
  ) {
    try {
      return await tenant.ownerCreateYear(r, org, b);
    } catch (e) {
      safeError(e);
    }
  }
  @Post('context/organization') organization(@Req() r: Request, @Body() b: any) {
    return tenant.pickOrganization(r, b);
  }
  @Get('context/years') years(@Req() r: Request) {
    return tenant.years(r);
  }
  @Post('context/year') year(@Req() r: Request, @Body() b: any) {
    return tenant.pickYear(r, b);
  }
  @Get('dashboard/chamber') dashboardChamber(@Req() r: Request) {
    return tenant.dashboardChamber(r);
  }
  @Get('dashboard-planner') planner(@Req() r: Request, @Query('chequePage') page?: string) {
    return tenant.work(r, 'read', async ({ c, a }) => dashboardPlanner(c, a, page));
  }
  @Post('dashboard-planner/notes') plannerNote(@Req() r: Request, @Body() b: any) {
    return this.operation(r, 'dashboardPlannerNote', b);
  }
  @Get('data/:name') async list(@Req() r: Request, @Param('name') name: string) {
    if (!Object.hasOwn(datasets, name)) fail('فهرست نامعتبر است.');
    const kind = ['fiscalStatus', 'fiscalYears'].includes(name) ? 'fiscal' : 'read';
    return tenant.work(r, kind, async ({ c, a, mode }) => {
      const node = datasets[name];
      if (mode === 'archive' && name !== 'fiscalStatus')
        fail('آرشیو فقط پروندهٔ سال انتخاب‌شده را نمایش می‌دهد.');
      if (a.role !== 'admin' && node.roles && !node.roles.includes(a.role)) fail('دسترسی ندارید.');
      const args: (number | string | null)[] =
        name === 'dashboard'
          ? [a.id, a.role]
          : name === 'shifts'
            ? [a.id]
            : name === 'shipments'
              ? [a.role]
              : ['invoices', 'payments'].includes(name)
                ? [a.role === 'seller' ? a.id : null]
                : [];
      return (await c.query(node.sql, args)).rows;
    });
  }
  @Get('intake-manifest/:id') intakeManifest(@Req() r: Request, @Param('id') raw: string) {
    return tenant.work(r, 'read', async ({ c, a }) => {
      if (!['warehouse', 'accountant', 'admin'].includes(a.role)) fail('دسترسی ندارید.');
      const header = (await c.query(intakeManifestDetailQuery, [id(raw)])).rows[0];
      if (!header) fail('بارنامه پیدا نشد.');
      const rows = (await c.query(intakeManifestLinesQuery, [header.id])).rows;
      const lines = a.role === 'warehouse' ? rows.map(({ cost, rate, ...field }) => field) : rows;
      return { ...header, lines };
    });
  }
  @Post('bank-statement/:report') @HttpCode(200) bankStatementReport(
    @Req() r: Request,
    @Param('report') report: string,
    @Body() b: unknown,
  ) {
    return tenant.work(r, 'read', async ({ c, a }) => {
      if (report === 'rows') return readBankStatementRows(c, a.role, b);
      if (report === 'candidates') return readBankStatementCandidates(c, a.role, b);
      if (report === 'history') return readBankStatementHistory(c, a.role, b);
      return fail('گزارش صورت‌حساب نامعتبر است.');
    });
  }
  @Post('bank-reconciliation') @HttpCode(200) bankReconciliation(
    @Req() r: Request,
    @Body() b: unknown,
  ) {
    return tenant.work(r, 'read', async ({ c, a }) => prepareBankReconciliation(c, a.role, b));
  }
  @Get('partnership-lot/:id') partnershipLot(@Req() r: Request, @Param('id') raw: string) {
    return tenant.work(r, 'read', async ({ c, a }) => readPartnershipLotAssignment(c, a, raw));
  }
  @Get('consignment-case/:id') consignmentCase(@Req() r: Request, @Param('id') raw: string) {
    return tenant.work(r, 'read', async ({ c, a }) => {
      const caseId = id(raw);
      const item = (await c.query(consignmentCaseQuery, [caseId])).rows[0];
      if (!item) fail('پروندهٔ حق‌العمل‌کاری پیدا نشد.');
      return {
        ...item,
        lots: (await c.query(consignmentCaseLotsQuery, [caseId])).rows,
        ...(['admin', 'accountant'].includes(a.role)
          ? (await c.query(consignmentCaseCoverageQuery, [caseId])).rows[0]
          : {}),
        sales:
          a.role === 'warehouse'
            ? []
            : (
                await c.query(consignmentCaseSalesQuery, [
                  caseId,
                  a.role === 'seller' ? a.id : null,
                ])
              ).rows,
      };
    });
  }
  @Get('consignment-lot/:id') consignmentLot(@Req() r: Request, @Param('id') raw: string) {
    return tenant.work(r, 'read', async ({ c, a }) => {
      const lotId = id(raw);
      const item = (await c.query(consignmentLotQuery, [lotId])).rows[0];
      if (!item) fail('بار حق‌العمل‌کاری پیدا نشد.');
      if (a.role === 'warehouse') return { ...item, sales: [] };
      return {
        ...item,
        ...(['admin', 'accountant'].includes(a.role)
          ? (await c.query(consignmentLotCoverageQuery, [lotId])).rows[0]
          : {}),
        sales: (await c.query(consignmentLotSalesQuery, [lotId, a.role === 'seller' ? a.id : null]))
          .rows,
      };
    });
  }
  @Get('settlement-preview') async previewSettlement(
    @Req() r: Request,
    @Query() query: Record<string, unknown>,
  ) {
    try {
      return await tenant.work(r, 'read', async ({ c, a }) => {
        allow('settle', a);
        return prepareSettlementForOwner(
          c,
          settlementPreviewFields({
            owner: query.owner,
            rateBp: query.rateBp,
            charge: query.charge,
            commissionRule: query.commissionRule,
            lineIds: query.lineIds,
            lot: query.lot,
            manifest: query.manifest,
          }),
        );
      });
    } catch (e) {
      safeError(e);
    }
  }
  @Get('settlement/:id') settlement(@Req() r: Request, @Param('id') raw: string) {
    return tenant.work(r, 'read', async ({ c, a }) => {
      allow('settle', a);
      const header = (await c.query(settlementDetailQuery, [id(raw)])).rows[0];
      if (!header) fail('صافی پیدا نشد.');
      return { ...header, lines: (await c.query(settlementDetailLinesQuery, [header.id])).rows };
    });
  }
  @Get('storage-service/:id') storageService(@Req() r: Request, @Param('id') raw: string) {
    return tenant.work(r, 'read', async ({ c, a }) => {
      allow('storageService', a);
      const value = (await c.query(storageServiceDetailQuery, [id(raw)])).rows[0];
      return value ?? fail('قبض خدمت پیدا نشد.');
    });
  }
  @Get('invoice/:id') invoice(@Req() r: Request, @Param('id') raw: string) {
    return tenant.work(r, 'read', async ({ c, a }) => {
      if (a.role === 'warehouse') fail('دسترسی ندارید.');
      const i = (await c.query(invoiceHeaderQuery, [id(raw), a.role === 'seller' ? a.id : null]))
        .rows[0];
      if (!i) fail('فاکتور پیدا نشد.');
      return {
        ...visibleInvoiceHeader(i, a.role),
        lines: (await c.query(invoiceLinesQuery, [i.id])).rows,
      };
    });
  }
  @Get('journal/:id') journal(@Req() r: Request, @Param('id') raw: string) {
    return tenant.work(r, 'read', async ({ c, a }) => {
      if (!['accountant', 'admin'].includes(a.role)) fail('دسترسی ندارید.');
      return (await c.query(journalDetailQuery, [id(raw)])).rows;
    });
  }
  @Get('party-statement/:id') partyStatement(
    @Req() r: Request,
    @Param('id') raw: string,
    @Query('from') from: unknown,
    @Query('through') through: unknown,
  ) {
    return tenant.work(r, 'read', async ({ c, a }) => {
      if (!['accountant', 'admin'].includes(a.role)) fail('دسترسی ندارید.');
      const value = (await c.query(partyStatementQuery, statementParams(raw, from, through)))
        .rows[0];
      return value ?? fail('طرف حساب پیدا نشد.');
    });
  }
  @Get('fiscal-year/:id') fiscalYear(@Req() r: Request, @Param('id') raw: string) {
    return tenant.work(r, 'fiscal', async ({ c, a, mode, yearId }) => {
      if (mode === 'archive' && String(id(raw)) !== yearId)
        fail('این پرونده متعلق به سال آرشیوی انتخاب‌شده نیست.');
      return fiscalReview(c, a, raw);
    });
  }
  @Post('op/:op') async operation(@Req() r: Request, @Param('op') op: string, @Body() b: any) {
    const key = r.get('Idempotency-Key');
    if (!key || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key))
      fail('شناسهٔ ثبت نامعتبر است.');
    if (!b || typeof b !== 'object' || Array.isArray(b)) fail('اطلاعات ثبت نامعتبر است.');
    const payload = hash(JSON.stringify(b)),
      fiscal = fiscalActions.has(op);
    try {
      return await tenant.work(
        r,
        fiscal ? 'fiscalWrite' : 'write',
        async (w) => {
          const { c, a } = w;
          if (['fiscalCreate', 'user'].includes(op) && !w.account.platform_admin)
            throw new ForbiddenException('این عملیات فقط برای سازندهٔ سامانه مجاز است.');
          allow(op, a);
          const inserted = await c.query(
            'INSERT INTO request_log(actor,key,action,payload)VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING key',
            [a.id, key, op, payload],
          );
          if (!inserted.rowCount) {
            const prev = (
              await c.query(
                'SELECT action,payload,result FROM request_log WHERE actor=$1 AND key=$2',
                [a.id, key],
              )
            ).rows[0];
            if (prev.action !== op || prev.payload !== payload)
              throw new ConflictException(
                'شناسه قبلاً برای ثبت دیگری استفاده شد. ابتدا نتیجه ثبت قبلی را بررسی کنید.',
              );
            return prev.result;
          }
          const result =
            op === 'user' ? await tenant.createTenantUser(w, b) : await execute(c, a, op, b);
          await c.query(
            'UPDATE request_log SET result=$3,fiscal_year_id=COALESCE($4,(SELECT id FROM fiscal_year WHERE active)) WHERE actor=$1 AND key=$2',
            [a.id, key, JSON.stringify(result), fiscal ? result.id : null],
          );
          return result;
        },
        fiscal || op === 'closeDay' || op === 'openingImport',
      );
    } catch (e) {
      safeError(e);
    }
  }
}
