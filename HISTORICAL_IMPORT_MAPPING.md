# Historical workbook mapping and reconciliation

Source workbook: `AL-AMEEN COOPERATIVE 2.xlsx`

This document defines a non-posting migration map. Preview and staging are separate
from operational posting. No historical row may affect receipts, member ledgers,
financing balances, business balances, journals, or bank balances until a later,
explicitly approved posting process is designed and authorised.

## Workbook structure

The workbook contains 56 sheets:

- 24 monthly Member Account Book (MAB) sheets covering January 2024 through
  December 2025.
- 24 corresponding cashbook sheets.
- General-ledger, trial-balance, balance-sheet, appropriation, and supporting
  schedules for year-end control and reconciliation.

MAB sheets are the member-level allocation source. Cashbooks and year-end
statements are control sources; they must not be imported as duplicate member
transactions.

## MAB mapping

| Workbook heading | Staging key | Intended system destination |
|---|---|---|
| ADM NO | `membershipNo` | Match to `members.membership_no` |
| NAMES | `memberName` | Match-review evidence; never overwrite a matched member automatically |
| CBN CHARGE / CBN CHARGES | `bankCharges` | Historical member-level CBN charge control/recovery; reconcile against expense account `5060` |
| REAL LOAN | `normalLoan` | Interest-free member financing repayment |
| COMP. LOAN | `compassionLoan` | Compassion financing repayment |
| LOAN | `loanControl` | Aggregate/control column; excluded from importable allocations |
| SAVINGS | `ordinarySavings` | Ordinary savings (`ORD_SAV`) |
| RAMADAN & ILEYA SAVINGS | `targetSavings` | Target savings (`TGT_SAV`) |
| SHARES & CAPITAL | `shareCapital` | Share capital (`SHARES`) |
| DEVELOPMENT LEAVY / LEVY | `developmentLevy` | Development levy |
| FIHE/FIS | `feasibilityLevy` | Feasibility/fine levy |
| COMMODITY / FOOD STUFF / ILEYA RAM / BUSINESS / BUS | `commodity` | Internal-business repayment; retain source heading in audit evidence |
| REG | `registrationFee` | Registration fee |
| BYE LAW | `bylawFee` | Bylaw fee |
| SOCIAL LEVY | `socialLevy` | Social levy |
| PASS BOOK | `passbookFee` | Passbook fee |
| OTHERS / SUNDARY | `other` | Exception queue until classified |
| TOTAL | `sourceTotal` | Workbook row-total control |

The source misspellings `LEAVY` and `SUNDARY` are deliberately accepted as
aliases. The source `LOAN` column is not treated as another normal-loan payment,
which prevents double counting if the control column is populated.

## Historical CBN charge policy

The legacy policy deducted NGN 50 from the cooperative receiving bank account
for a transfer above NGN 10,000. The workbook records two distinct controls:

- member-level `CBN CHARGES` in the MAB and debit side of the cashbook;
- actual `BANK CHARGES` deducted on the credit side of the cashbook.

They must be reconciled separately. Actual bank deductions use:

```text
Dr 5060 Historical CBN and Bank Transfer Charges
Cr 1021/1022 Affected Cooperative Bank Account
```

The MAB CBN-charge amount is retained as historical recovery/control evidence
against account 5060 and must not be confused with the actual bank deduction.
The gross member receipt/allocation remains separate from the bank expense.
The current policy places the charge on the sender, so the live collection
engine must not create a CBN charge or reduce current member allocations.

## Reconciliation gates

For each MAB row:

1. Match `ADM NO` exactly after whitespace/case normalization.
2. Compare the member name and flag material differences for review.
3. Sum importable allocations and compare them with the workbook `TOTAL`.
4. Keep unmatched members, non-zero row differences, and sundry values as exceptions.

For each month:

1. Sum MAB allocations by category.
2. Reconcile the MAB grand total to the corresponding cashbook receipt/control total.
3. Reconcile loan and business repayments to their control accounts.
4. Reconcile savings and shares to member-control ledger totals.

For each year:

1. Roll monthly controls into the General Ledger and Trial Balance.
2. Reconcile closing control accounts to the Balance Sheet.
3. Record every difference with source sheet, source row/cell, amount, owner,
   resolution note, and approval.

## Observed source exception

The workbook's `25 TB` sheet currently reports debit total NGN 91,287,764.70,
credit total NGN 91,992,364.70, and a difference of NGN -704,600.00. This must
remain a reconciliation exception; the importer must not manufacture a balancing
entry or post the difference automatically. The sheet title also still says 2024,
so its period must be confirmed from sheet context rather than title text alone.

## Safety boundary

The current backend supports workbook preview and isolated staging only. There is
no posting endpoint. Approval of a staged batch does not post financial entries.
Database migration `backend/sql/001_historical_import_staging.sql` creates only
the isolated staging tables and must be applied separately by an authorised
operator.
