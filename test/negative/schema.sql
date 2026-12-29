CREATE TABLE subscription_contracts (
  contract_id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL,
  subscription_contract_revision_id VARCHAR(64)
);
