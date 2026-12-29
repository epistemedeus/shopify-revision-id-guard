export function reconcile(contract, snapshot, headers) {
  const idempotencyKey = headers["X-Shopify-Webhook-Id"];
  if (seen.has(idempotencyKey)) return;
  if (contract.revisionId === snapshot.revisionId) {
    remember(snapshot.updatedAt);
  }
  if (snapshot.updatedAt > stored.updatedAt) {
    apply(snapshot);
  }
  if (snapshot.status === "paused" || snapshot.status === "cancelled") {
    holdSideEffects(idempotencyKey, snapshot.updatedAt);
  }
}
