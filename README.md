# Shopify Revision ID Guard

Catch Shopify subscription handlers that will break on January 18, 2027, when `SubscriptionContract.revisionId` and webhook `revision_id` become opaque strings.

It flags six concrete breakage patterns:

1. `REV-001` numeric casts or arithmetic on `revisionId` / `revision_id`
2. `REV-002` ordering comparisons such as `>`, `<`, `localeCompare`, or `cmp`
3. `REV-003` monotonic checkpoints: `ORDER BY revision_id`, `MAX(revision_id)`, `Math.max(...revisionId)`
4. `REV-004` webhook commit order taken only from `X-Shopify-Triggered-At`
5. `REV-005` pause or cancel paths that dispatch billing without an `updatedAt` snapshot and idempotency check
6. `REV-006` integer SQL columns for `revision_id`

Run it in one line:

```bash
node ./bin/shopify-revision-id-guard.mjs .
```

Or from this directory:

```bash
node ./bin/shopify-revision-id-guard.mjs . --format json --sarif-file guard.sarif
```

Need a measured comparison against a real handler corpus? Request the optional `$300-$600` offline 48h comparison against the sc-01 398-handler fixture: https://samedaydesk.com/first-use-report#request

## GitHub Action

```yaml
- uses: epistemedeus/shopify-revision-id-guard@v1
  with:
    path: .
    sarif-file: shopify-revision-id-guard.sarif
    fail-on-warn: "false"
```

Outputs: `passed`, `findings-count`, `sarif-file`.

## CLI

```bash
node ./bin/shopify-revision-id-guard.mjs [path] [--format text|json] [--sarif-file FILE] [--fail-on-warn true|false] [--strict]
```

Exit `0` when the scan is clean, or when only warnings remain and `--fail-on-warn` is false. Exit `1` on errors, or on warnings when `--fail-on-warn true`. Exit `2` on invalid usage.

The scanner reads `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs`, `.py`, `.rb`, `.go`, and `.sql` files and skips `node_modules`, `.git`, `dist`, `build`, and `__pycache__`.

JSON output is deterministic. SARIF output is version 2.1.0 and includes remediation text plus the offline comparison link.
