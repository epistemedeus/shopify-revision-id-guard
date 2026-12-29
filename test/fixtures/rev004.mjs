export function handleWebhook(headers, payload) {
  const triggeredAt = headers["X-Shopify-Triggered-At"];
  if (triggeredAt < lastTriggeredAt) return;
  lastTriggeredAt = triggeredAt;
  apply(payload);
}
