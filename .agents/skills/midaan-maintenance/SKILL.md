---
name: midaan-maintenance
description: Maintain Midaan Hesab features, navigation, accounting workflows and its browser training demo. Use when changing or verifying this repository or preparing a demo release.
---

# Midaan maintenance

Read the root `AGENTS.md`. Start with [README](../../../README.md) for build setup and [the training guide](../../../docs/TRAINING-AND-ACCEPTANCE.fa.md) for the corresponding real user workflow. Use [the change history](../../../docs/CHANGELOG.fa.md) to identify previous decisions and known limits.

## Choose the right change surface

- **Navigation:** define groups and aliases in `web/src/navigation.ts`; the reusable accordion is `web/src/workspace-menu.ts`. Page metadata and operations live in `web/src/config.ts`. Check a privileged role and a restricted role. In the RTL sidebar, verify chevrons point left when collapsed and down when expanded. New actions must also be authorized in the server code.
- **Forms and display:** use `FaNumberInput` and `locale.ts` for amounts, and `OptionOverlay` for choices. Build Tailwind through PostCSS without Preflight; keep local assets, reduced motion, and the print path. Exercise typing, paste, caret/deletion at a grouping separator, selection inside a modal sheet, Esc priority, and both outcomes of the custom discard dialog.
- **Brand:** use local assets from `web/src/brand`; verify the installed app and the subpath training build, image decoding in mobile Chromium, and monochrome receipts through real PDF generation. Keep the mascot and showcase art out of financial work.
- **Definitions:** check the [timed video matrix](../../../docs/DEFINITIONS-VIDEO-AUDIT.fa.md). Separate reference-only menu items from demonstrated rules; test definitions without postings, and check bank-account identity when a book leaf is issued and paid.
- **Editable dates:** use `PersianDatePicker` and `persian-date.ts` (Solar Hijri 1200–1599, no CDN). Test typed and calendar entry, leap Esfand, Tehran’s day boundary, keyboard dismissal, and the final Gregorian date-only request.
- **Organization isolation:** read api/tenancy.ts and the multi-organization setup in README. Preserve central identity, role per membership, a transaction-local tenant namespace, and context-token binding. Run the organizations integration test through the embedded PostgreSQL runner and verify the corresponding browser-only organization adapter when changing onboarding or permissions.
- **Consignment:** follow [the timed comparison](../../../docs/CONSIGNMENT-VIDEO-AUDIT.fa.md). Keep weight evidence and financial settlement separate; verify sale status on unbounded SQL counts, not a truncated detail list.
- **Freight and counting:** verify manifest rollback and unique waybill, both weighting modes, and count/stock-move reconciliation. Owned shortages go through the existing costed loss flow; owned surplus without valuation is rejected.
- **Settlement and storage:** test automatic sale loading, live rate/deduction/row changes on mobile, rejection of out-of-range values, a real concurrent return before confirmation, effective commission lookup, and historical receipt amounts. For storage, reconcile the independent service posting, reject overlapping custody dates, and verify stock does not change.
- **Fiscal years and reports:** locate `api/fiscal.ts`, migration 003 and the twelve-module acceptance matrix. Test authorization, overlap, year-end and day locks, close retries, audit, rollover balance and role-filtered reports. For the real database scenario use the command in the test report.
- **Initial opening:** follow [the evidence and test scenario](../../../docs/OPENING-VIDEO-AUDIT.fa.md). Test late validation rollback, same-key retry vs competing fresh-key attempts, no standalone person or payment, a real overdue date-only value, explicit outgoing bank and preserved party balances after collection/payment. In the demo create a blank organization instead of altering the seeded one.
- **Financial operations:** look at `api/ops.ts`, `api/datasets.ts` and `sql/` before editing. The demo and production share the operations and dataset definitions. Verify exact inputs, valid/invalid paths, affected balances, and retry behavior rather than adding separate demo math.

## Pick tests that match the change

- For the [one-stall pilot](../../../docs/ONE-STALL-PILOT.fa.md), verify fresh isolated storage, secure cookie flags, rejection of public signup and yearless posting, restoration from a PostgreSQL archive with active sessions excluded, and printer/network acceptance separately on the actual premises.

- For daily sales, verify a general anonymous invoice across owned and consignment lots, no separate payment input, correct till/refund without a receivable, and unchanged scoped checks. Freeze credit receipts at issue across concurrent sales, later payments/refunds and reprints; hide customer history for the seller role. Test A5 and thermal printing.

- For partnership contract assignment, test Tehran intake date eligibility, membership, ledger neutrality and the same locked version for transferred lots. Keep declarations separate from money allocation.
- For settlement batches, verify explicit output confirmation, a cancelled preview with no output history, separate A5 cover starts, and no movement in the journal.
- For print changes, use Chromium preferCSSPageSize, assert every PDF MediaBox, and test a long A4 report for pagination; avoid masking page-size CSS by passing a test paper format. Inspect embedded Persian fonts and the test training label.
- For [cash-to-bank deposits](../../../docs/ACCOUNTING-VIDEO-AUDIT.fa.md), test exact bank scope, shift closing balance, competing deposits and same-key replay, normalized receipt collisions, and absence of invoice/party/payment side effects. Verify the journal receipt in the mobile drawer.
- For bank statement matching, exercise same-account/exact-amount filtering, a rejected cross-account link, competing links, audit on reversal, and unchanged ledger/stock. Run the browser path with fixture statement data.
- For bank-account scope, compare legacy aggregate totals with per-account results before/after a new payment, cash rejection, and cheque clearing. Keep real bank statements and full account identifiers out of synthetic tests and public demo.
- For backup procedures, run node test-db/backup-recovery.mjs with compatible PostgreSQL tools. Verify membership boundaries, ledger and stock, restored sequences and request keys, and require fresh sign-in after restore.
- For bank comparison and partnership terms, run the focused integration tests with the preview PGlite dependency. For cutoff changes, run the following-year acceptance and verify late cheque events are excluded and no duplicate postings are created.
- For a multi-item consignment case, test a mixed manifest, a transfer-created descendant lot, and a distinct manifest for the same owner. Verify per-lot stock, historical scope, and lot-specific versus manifest-specific settlement isolation.
- For a multi-buyer batch, deliberately fail row 2 after row 1 can post, compare invoices, journal and available grams before/after, then compare concurrent same-key results. On desktop check aligned rows and safe Enter; on mobile check touch and narrow-width totals.
- For the consignment case, exercise anonymous cash and distinct named credit buyers against the same lot, refund through an open till, and review exact commission with a decimal percent. Verify that another lot for the same owner is excluded from a lot-specific settlement, and explain separately whether multi-buyer input is batched.
- For local owned purchases follow the [video audit](../../../docs/PURCHASE-SALE-VIDEO-AUDIT.fa.md). Test half-up cost, cash-vs-credit, unauthorized warehouse payment, concurrent funding checks, replay, and cost of a later partial sale; test the existing entry drawer.
- For direct agent purchases verify separate sellers, cash-at-shift versus credit, atomic rollback, idempotency, exact cost of sales/loss/return, and that reports create receivables but no local invoice or cash receipt. Verify live pricing and results in the same dialogs on mobile.
- For [multi-lot dispatch](../../../docs/BARBARCON-VIDEO-AUDIT.fa.md), test exact rollback, same-key retry, owner and kind mismatch, adding to an open group, rejection once fully closed, and no ledger or invoice on dispatch. Check mobile entry and live weight/net. For shipment results, test the 10 → 6 → 0 kg scenario in PostgreSQL and Chromium. Verify role denial, a stale parallel report, retry with the same key, only one return to stock, and no new ledger amount for a pure non-owned loss. Review migration 008 and retain the historical one-shot shipment totals.
- For consignment intake, verify «حق‌العمل‌کاری ← بار حق‌العمل‌کاری», tap the dedicated registration button as warehouse, confirm the posted record reaches the filtered list and the general inventory, and check F2 and unchanged mixed-intake defaults.

- Start from the root with `npm run build` and `npm test` (the default unit run does not replace the real database test).
- For PostgreSQL or end-to-end entry/printing/permissions, install the `test-db` dependencies and run `node test-db/run.mjs`, which uses a temporary database.
- For the public demo, install `preview` and `test-db` dependencies as described in README. Run `node preview/src/manifest.mjs`, then `node preview/src/test-training.mjs` and `node preview/src/test-browser.mjs . preview/dist`. The latter checks a subpath and blocks external requests; it does not certify Portainer, hardware, or production accounting.
- For overview changes, test the `dashboard` dataset and the `WorkspaceDashboard` component together: empty and populated periods, warehouse visibility, and recent invoice drill-down. For landing changes, exercise `landing.html → index.html` and the guide under the Pages subpath; the manifest resolves the local font assets.
- After an authorized GitHub Pages publish, check that the live HTML points to the exact new asset hashes and serve a versioned link. Update docs in the same source change; record what was not tested when relevant.
