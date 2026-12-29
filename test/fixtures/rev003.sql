SELECT contract_id, MAX(revision_id) AS checkpoint
FROM subscription_contracts
GROUP BY contract_id
ORDER BY revision_id DESC;
