# Shopify Revision ID Guard

Find handlers that could discard a newer Shopify subscription contract revision because its ID looks smaller. Treat `SubscriptionContract.revisionId` and webhook `revision_id` as opaque values. Compare them only for equality.

Starting as early as **January 18, 2027**, a [newer contract revision](https://shopify.dev/docs/apps/build/purchase-options/subscriptions/contracts#revision-id) may have a lower ID in any API version, according to [Shopify's December 15 changelog](https://shopify.dev/changelog/posts/shopify-ids-are-opaque-strings-and-will-no-longer-imply-order).

## Try it with Node.js 22 or later

From the guard checkout, run the included example. No install is needed.

```bash
node bin/shopify-revision-id-guard.mjs test/fixtures/rev002.ts
```

**Expected result**

`rev002.ts:2:10: error REV-002` (exit 1)

The line `return revisionId > lastRevisionId;` mistakes sort order for recency. On a change signal, read the current contract and reconcile its status and `updatedAt`. If timestamps tie, recheck current state before acting.

To scan your own repository, run these commands from its root. Keep the guard outside the scan so its deliberately failing fixtures stay out of your results.

```bash
guard="$(mktemp -d)"
git clone --depth 1 --branch v1.0.2 https://github.com/epistemedeus/shopify-revision-id-guard.git "$guard"
node "$guard/bin/shopify-revision-id-guard.mjs" . --format json --sarif-file guard.sarif
```

The command prints JSON and writes `guard.sarif`. Check each finding's file, line and suggested fix.

## Reading findings

This static scan matches source patterns. It can miss behavior or flag code guarded elsewhere. Review each match in context.

| Rule | What to review |
| --- | --- |
| REV-001 | Numeric casts or arithmetic that can change an ID |
| REV-002 | Ordering comparisons such as `>`, `<`, `localeCompare` or `cmp` |
| REV-003 | Checkpoints based on `ORDER BY revision_id`, `MAX(revision_id)` or `Math.max` |
| REV-004 | Webhook trigger time without an update timestamp in the file |
| REV-005 | Files mentioning dispatch and a paused or canceled state without both snapshot and idempotency checks |
| REV-006 | Integer columns that may constrain which IDs can be stored |

Use `X-Shopify-Webhook-Id` to drop duplicate deliveries. [Shopify explains](https://community.shopify.dev/t/40692/9) why `X-Shopify-Triggered-At` can put closely spaced changes in the wrong order. Process one contract at a time. Query `subscriptionContract` for current status and `updatedAt` before acting.

## GitHub Action

Use these steps in a job on `ubuntu-latest`.

```yaml
steps:
  - uses: actions/checkout@v4
  - uses: actions/setup-node@v4
    with:
      node-version: '22'
  - uses: epistemedeus/shopify-revision-id-guard@v1.0.2
    with:
      path: .
      sarif-file: shopify-revision-id-guard.sarif
      fail-on-warn: "false"
```

The action sets `passed`, `findings-count` and `sarif-file`.

## CLI

```bash
node ./bin/shopify-revision-id-guard.mjs [path] [--format text|json] [--sarif-file FILE] [--fail-on-warn true|false] [--strict]
```

Exit 0 for a clean scan or warnings only. Errors exit 1. Use `--strict` or `--fail-on-warn true` to fail on warnings too. Invalid usage exits 2.

The scanner reads `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs`, `.py`, `.rb`, `.go`, and `.sql` files and skips `node_modules`, `.git`, `dist`, `build`, and `__pycache__`.

## Compare handlers

The static scan never runs your handler. The optional offline comparison tests how your handler responds to a sequence of events.

### Example

1. You have active revision `102` on file. A fresh read returns active revision `101`. Accept the newer snapshot.
2. Another read with the same timestamp shows paused revision `101`. Apply the pause even though the ID matches.
3. An old active webhook arrives twice. The first delivery prompts a fresh read that still says paused. Ignore the duplicate.

**Expected result**

The contract stays paused. No extra billing or fulfillment occurs.

### What you get

We report pass or fail for each event, identify the first disagreement with your expected outcome, and provide a test case you can rerun.

The comparison costs **300 USD for one handler** or **600 USD for two**. We deliver within 48 hours of agreeing on inputs and scope.

[Email SameDayDesk](mailto:contact@samedaydesk.com?subject=Shopify%20subscription%20handler%20comparison) with the failure scenario and the result you expect.
