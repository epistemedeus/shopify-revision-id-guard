def as_int(rev):
    return int(revision_id)

def apply(webhooks, state):
    ordered = sorted(webhooks, key=lambda wh: int(wh["revision_id"]))
    for wh in ordered:
        if int(wh["revision_id"]) < int(state["revision_id"]):
            continue
        if wh["revision_id"] == state["revision_id"]:
            continue
        state["revision_id"] = wh["revision_id"]
