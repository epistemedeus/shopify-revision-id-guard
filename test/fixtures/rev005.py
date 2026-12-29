def on_contract_update(contract):
    if contract["status"] in ("paused", "cancelled", "canceled"):
        queue_billing_retry(contract["id"])
        dispatch_shipment(contract["id"])
