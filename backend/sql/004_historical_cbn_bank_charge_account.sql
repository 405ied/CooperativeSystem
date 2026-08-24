-- Historical receiver-side CBN/bank transfer charge.
-- This account supports legacy reconciliation only. Current receipts must not
-- automatically deduct this charge from the cooperative or the member.
INSERT INTO chart_of_accounts
    (parent_account_id, account_code, account_name, account_type,
     normal_balance, allow_posting, is_active)
SELECT
    parent.account_id,
    '5060',
    'Historical CBN and Bank Transfer Charges',
    'expense',
    'debit',
    TRUE,
    TRUE
FROM chart_of_accounts parent
WHERE parent.account_code = '5010'
  AND NOT EXISTS (
      SELECT 1 FROM chart_of_accounts existing
      WHERE existing.account_code = '5060'
  );
