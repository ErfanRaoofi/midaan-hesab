# Midaan Hesab project rules

These rules apply to this repository. Developer coordination is in this file; task-specific maintenance procedure is in [midaan-maintenance](.agents/skills/midaan-maintenance/SKILL.md).

## Keep the record current

- For each meaningful change, update [the project change history](docs/CHANGELOG.fa.md) in the same commit: what changed, what was tested, and any relevant gap. Keep [README](README.md) current when setup or the public workflow changes. Update the [training guide](docs/TRAINING-AND-ACCEPTANCE.fa.md) for user-facing workflows and [the test report](docs/TESTED.fa.md) when coverage changes.
- Update the maintenance skill when a repeatable procedure changes. Update this file when a durable project rule changes; do not copy routine commit history into agent instructions. Do not record private credentials, real accounting data, or session details.

## Preserve accounting and interface behavior

- Classifications in Definitions are descriptive, not accounting rules or privileges. Do not infer roles for existing counterparties or convert catalog units into grams without a reviewed model. Link chequebook leaves to the explicit tenant bank account; reject range overlap or reuse and use the same account on payment.

- Keep money as exact integer rials and weight as integer grams at the API and database boundaries. Rial/toman conversion is a display and input concern. Never change historical postings or rounding implicitly in a UI change.
- Use the shared Solar Hijri picker for editable user dates. Keep date-only API values in Gregorian `YYYY-MM-DD`, use Asia/Tehran for “today,” and reject invalid dates rather than normalizing them forward.
- Resolve organization membership and fiscal context on the server for every business request. Use the validated tenant schema in a transaction, never an arbitrary client schema or pooled session-wide search path. Reject stale or cross-session context headers and keep closed-year views read-only and period-scoped.
- Label consignment as حق‌العمل‌کاری and default new inbound lots and manifest lines to it; keep the persisted consignment value for existing records. Dedicated consignment entry must use the existing lot write and role checks, with consignment fixed in the form. Filter its list in the shared query before applying the row limit.
- Keep truck gross/tare and declared freight as receipt evidence; never infer stock allocation or post charges from these fields.
- Derive multi-item consignment scope from immutable intake-manifest links and descendant consignment lots. Enforce it in server writes and preview digests; never include owned/partnership items, unrelated manifests or another tenant. Lock affected lots in sorted ID order.
- Batch consignment sales must call the same single-sale accounting path. Commit stock, postings, invoices, and the batch together; never partially post invalid rows, or retry with a new key when the result is uncertain.
- Cash-only unidentified consignment sales are paid in full at issue and must not create receivables; returns go through an open, sufficiently funded refund shift. Keep the case-specific commission input as a real percentage in the UI and exact basis points at the API boundary. Bind a lot-specific settlement to its exact lot and owner in both preview and final write.
- For a shipment result, lock and compare the last outstanding weight before appending work-day history. Keep returned stock, net settlement and report totals in one transaction. Do not treat in-transit loss as a second stock deduction or a local sale. Do not backfill old financial postings.
- Treat a multi-item intake manifest and inventory count as atomic stock/accounting operations. Never subtract tare twice, silently value owned surplus, or accept a stale book quantity when the client has sent it.
- Recompute settlement previews under the write lock and reject stale confirmation keys. Keep versioned commission presets immutable. Post manually billed storage as separate service revenue without changing stock or purchase cost.
- Never infer account-level bank balances from the legacy aggregate bank account. Keep bank_account_id NULL for old unassigned journal lines and attach only explicitly selected organizational accounts to new bank lines. Bank comparison is read-only. A statement match is an audited one-to-one link, not a financial posting. Validate exact account, direction and amount, and preserve the original link after reversal. Partnership terms are explicit, versioned shares. Link an eligible version once to the canonical partnership lot, propagate by lineage, and never treat that link as authority for amount allocation or posting.
- Serialize fiscal closing and reopening with normal posting. Treat the fiscal carry snapshot as an audited view of the same ledger, not a second posting or a second set of lots or cheques. Distinguish this from statutory opening and closing entries.
- Keep role enforcement and idempotent writes on the server. Hiding an action or a menu is not an authorization check. Menu entries must lead to an implemented page or action and respect both page and action permissions. Refer to the SiB training as evidence for structure, not proof of feature parity.
- Prefer one visible menu location per workflow. Keep related actions on the working record or its list instead of adding groups or duplicate entries. Reveal advanced controls only when useful.
- Keep Persian RTL, the full-height left-hand entry drawer and its custom discard confirmation, live-grouped Persian numeric input, and the existing keyboard flow. Ordinary Enter must not finalize a transaction. Keep selection lists over the form rather than reflowing it. Use explicit geometry, not bidi-mirrored text glyphs, for navigation chevrons. Use local Tailwind builds and bundled font assets; preserve reduced-motion and print behavior; do not add a runtime CDN dependency.

## Verify and release

- Keep the display name حجره‌بان, existing URLs and configuration IDs, and all brand assets local. Reserve the mascot for the public landing page and use the monochrome mark on thermal receipts; preserve the issuer name and training warning. See [visual assets](docs/BRAND.fa.md).

- Do not let print alter domain state. Log output of consignment settlements separately only on explicit user confirmation, never from browser print events; a log is not device proof. A5 operational receipts, 80/58 thermal invoice layouts and A4 reports must select a CSS paper size from the visible document, bundled Persian fonts, only the authorized document body, and real PDF dimension regression tests.
- Always rehearse restore against a newly created isolated synthetic database. Exclude active sessions from backup but retain financial request keys; never restore to a live target during verification.
- Use the test matrix in the maintenance skill. Tests use synthetic records. Clearly distinguish local verification, a published GitHub Pages training demo, and a production installation. Never imply that hardware, Portainer, or a real accounting workflow was validated by the browser demo.
- Treat dashboard aggregates, trends, and recent items as role-scoped server data. Keep illustrative landing figures and demo-only history separate from operational data; do not remove the pilot and training disclosures.
- Version source and docs on `main`; publish only the generated training output to `gh-pages` when a demo release is in scope. Do not publish production data or secrets, or overwrite unrelated repository changes.
