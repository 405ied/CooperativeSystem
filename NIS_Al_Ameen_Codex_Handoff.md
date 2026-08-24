# NIS Al-Ameen Cooperative Management System — Codex Handoff

**Handoff date:** 18 August 2026  
**Project root:** `C:\CooperativeSystem`  
**Backend:** Node.js + Express + MySQL, port `5000`  
**Frontend:** React + Vite, normally port `5173`  
**Database:** `cooperative_db`

## 1. Purpose and scope

This project is a cooperative management system for **NIS Al-Ameen Interest-Free Multipurpose Cooperative Society**, serving Muslim officers within the Nigeria Immigration Service. The system manages member registration, savings, share capital, monthly levies, interest-free member loans, compassion loans, internal business transactions, receipts/collections, accounting journals, approvals, period control, reporting, PDFs, audit history, and a React management interface.

The system is intentionally **interest-free**. Member loan accounting must never calculate or post interest. Internal/external business uses a fixed disclosed profit on cooperative-purchased goods/assets rather than loan interest.

## 2. High-level architecture

```text
Browser / React frontend (Vite, :5173)
        |
        | Axios + Bearer JWT
        v
Express REST API (:5000)
        |
        | mysql2 pooled connections + transactions
        v
MySQL database: cooperative_db
        |
        +-- operational tables
        +-- member sub-ledger
        +-- financing / loan schedules
        +-- business schedules
        +-- general ledger / journals
        +-- audit / approvals / period control
        +-- reports / PDFKit documents
```

### Authentication
- Login endpoint returns JWT and user information.
- Frontend stores `token` and `user` in `localStorage`.
- Axios request interceptor adds `Authorization: Bearer <token>`.
- React uses a `ProtectedRoute` wrapper.
- CORS is enabled for `http://localhost:5173`.

### Accounting model
- Receipt posting is transactional.
- Receipt amount must reconcile to receipt allocations.
- Financial events post journal entries and line items.
- Member savings/share balances are represented in `member_ledger_entries` by direction (`credit`/`debit`).
- Development Levy accrual recognizes income at accrual time: Dr Development Levy Receivable / Cr Development Levy Income. Payment subsequently clears the receivable.

## 3. Current folder structure

### Backend

```text
C:\CooperativeSystem\backend
├── package.json
├── .env
└── src
    ├── server.js
    ├── routes
    │   ├── auth.js
    │   ├── members.js
    │   ├── collections.js
    │   ├── periods.js
    │   ├── reports.js
    │   └── ...other route modules already present
    ├── middleware
    │   └── ...authentication / role middleware
    └── ...database/config/helper modules
```

Important installed packages include `express`, `mysql2`, `dotenv`, `bcrypt`, `jsonwebtoken`, `cors`, and `pdfkit`.

### Frontend

```text
C:\CooperativeSystem\frontend\src
├── api
│   └── api.js
├── components
│   ├── Sidebar.jsx
│   ├── Topbar.jsx
│   ├── StatCard.jsx
│   └── RecentReceipts.jsx
├── layouts
│   └── DashboardLayout.jsx
├── pages
│   ├── Login.jsx
│   ├── Dashboard.jsx
│   ├── Members.jsx
│   ├── MemberDetails.jsx
│   └── Collections.jsx
├── App.jsx
├── main.jsx
└── index.css
```

`api.js` uses:

```js
baseURL: "http://localhost:5000/api"
```

## 4. Database inventory

Database: `cooperative_db`.

The working schema has approximately 40+ operational tables. Confirmed tables include:

```text
members
member_accounts
member_account_types
member_ledger_entries
member_monthly_levies
member_next_of_kin
users
roles
user_roles
permissions
role_permissions
receipts
receipt_allocations
journal_entries
journal_line_items
chart_of_accounts
monthly_batches
monthly_account_book
fiscal_periods
cooperative_periods
cooperative_period_status_history
financing_products
financing_applications
financing_accounts
financing_installments
installment_payments
financing_guarantors
financing_security
approval_requests
approval_actions
notification_queue
audit_logs
bank_accounts
branches
documents
payment_methods
disbursements
distribution_runs
member_distributions
system_settings
business_installments
business_installment_payments
```

Confirmed views:

```text
v_member_account_balances
v_financing_balances
v_trial_balance
```

### 4.1 Key member tables

#### `members`
Verified fields include:

```text
member_id BIGINT PK
branch_id
membership_no
first_name
middle_name
last_name
phone
email
gender
date_of_birth
address
occupation
employer
joined_date
status
exit_date
created_at
updated_at
rank_id
actual_monthly_salary
```

Salary rule:

```sql
COALESCE(members.actual_monthly_salary, nis_ranks.eligibility_salary)
```

is the member's applicable salary for eligibility checks.

#### `member_account_types`
Canonical codes currently used by the application:

```text
ORD_SAV  Ordinary Savings
TGT_SAV  Target Savings
SHARES   Share Capital
```

Legacy hyphenated codes (`ORD-SAV`, `TGT-SAV`, `SHARE`) existed for older rows and member 2 was repaired to canonical account type IDs.

#### `member_accounts`
Verified schema:

```text
member_account_id BIGINT PK AUTO_INCREMENT
member_id BIGINT NOT NULL
account_type_id INT NOT NULL
account_no VARCHAR(40) UNIQUE NOT NULL
opened_date DATE NOT NULL
closed_date DATE NULL
status ENUM('active','frozen','closed') DEFAULT 'active'
```

#### `member_monthly_levies`
Verified schema:

```text
levy_id BIGINT PK AUTO_INCREMENT
member_id BIGINT NOT NULL
period_year SMALLINT NOT NULL
period_month TINYINT NOT NULL
development_levy_due DECIMAL(18,2) DEFAULT 300.00
development_levy_paid DECIMAL(18,2) DEFAULT 0.00
status ENUM('unpaid','partially_paid','paid') DEFAULT 'unpaid'
paid_date DATE NULL
created_at TIMESTAMP
updated_at TIMESTAMP
```

Critical unique index already exists:

```text
uq_member_monthly_levy(member_id, period_year, period_month)
```

Other indexes include `idx_levy_period` and `idx_levy_member_status`.

### 4.2 Receipts and accounting

#### `receipts`
Verified schema:

```text
receipt_id BIGINT PK AUTO_INCREMENT
receipt_no VARCHAR(50) UNIQUE
member_id BIGINT NULL
receipt_date DATETIME NOT NULL
payment_method_id INT NOT NULL
bank_account_id INT NULL
amount DECIMAL(18,2) NOT NULL
external_reference VARCHAR(100) NULL
purpose VARCHAR(255) NOT NULL
status ENUM('pending','confirmed','posted','reversed','cancelled') DEFAULT 'pending'
journal_id BIGINT NULL
created_by BIGINT NOT NULL
created_at TIMESTAMP
reversed_at DATETIME NULL
reversed_by BIGINT NULL
reversal_reason VARCHAR(255) NULL
reversal_journal_id BIGINT NULL
```

`receipt_allocations` stores the split of a receipt. Known allocation types in active use include:

```text
feasibility_levy
development_levy
registration_fee
bylaw_fee
passbook_fee
shares
financing_repayment
internal_business_repayment
target_savings
savings
```

Known linkage fields include `receipt_id`, `member_account_id`, `business_id`, `levy_id`, and amount.

### 4.3 Internal business payment table

`business_installment_payments` verified schema:

```text
business_installment_payment_id BIGINT PK AUTO_INCREMENT
business_installment_id BIGINT NOT NULL
receipt_allocation_id BIGINT NOT NULL
amount DECIMAL(18,2) NOT NULL
payment_date DATE NOT NULL
created_at TIMESTAMP
```

A duplicate INSERT bug in `collections.js` was previously found and removed. Two legitimate code locations still reference this table for different payment paths.

### 4.4 Payment methods and banks

Payment methods currently returned by the API:

```text
1 CASH     Cash
2 BANK     Bank Transfer
3 POS      POS
4 CHECKOFF Payroll Check-off
9 CHEQUE   Cheque
```

Current cooperative bank accounts:

```text
ECO BANK PLC
NIS OSUN COMMAND AL AMEEN INT FREE MPCS
2093073340

STANBIC IBTC
M/S NIG IMMIGRATION SERVICE OSUN AL-AMMEN
0005728182
```

Operational preference: bank transfer and cheque are common; cash should generally be limited to petty cash handled by the treasurer.

## 5. Chart of Accounts highlights

Known account codes:

```text
1010 Cash on Hand
1020 Bank Account
1021 Cooperative Bank Account - STANBIC IBTC
1022 Cooperative Bank Account - ECO BANK PLC
1100 Member Interest-Free Loan Receivable
1110 Internal Business Receivable
1120 External Business Receivable
1130 Member Development Levy Receivable
1200 Business Assets
1210 Motor Vehicles and Buses
2010 Member Ordinary Savings
2020 Member Target Savings
3010 Member Share Capital
3020 Retained Surplus
4010 Internal Business Profit
4020 External Business Profit
4030 Bus Hire Income
4040 Other Business Income
4050 Administrative Fees
4060 Development Levy Income
4070 Feasibility Levy Income
4080 Registration Fee Income
4090 Bylaw Fee Income
4100 Passbook Fee Income
```

## 6. Core business rules

### 6.1 Cooperative periods
- Operational cooperative month runs from the **21st to the 20th**, e.g. July 2026 = 2026-07-21 through 2026-08-20.
- Periods may be `open` or `closed`.
- Posting into a closed period must be blocked unless the period is formally reopened.
- Reopen/close actions are written to `cooperative_period_status_history` with old status, new status, reason, actor and timestamp.

### 6.2 Development Levy
- ₦300 per active member per cooperative period.
- Accrues even if the member makes no payment.
- Unpaid levy carries forward as arrears.
- Must be created at period opening for every active member.
- Exactly one row per member/period, enforced by unique index.
- Collections must settle **oldest eligible arrears first**.
- **Future periods must never be paid early.** The collection levy query was changed to join `cooperative_periods` and require `cp.start_date <= paymentDate`.
- Report distinction:
  - `levies.development.outstanding` = that period only.
  - `outstandingObligations.developmentLevy` = cumulative arrears as of that period end.

### 6.3 Feasibility/Fine Levy
- ₦50 once per member per cooperative period **only when at least one qualifying payment occurs**.
- Does not accrue in a period with no qualifying payment.
- Multiple payments in the same cooperative period must not multiply the fee.
- It is not created during period opening.

### 6.4 Onboarding fees
For a new member, mandatory early collections are:

```text
Registration Fee   ₦1,000
Bylaw Fee            ₦500
Passbook Fee         ₦500
```

### 6.5 Share Capital
- Maximum/required share capital configured at ₦20,000 per member.
- Canonical account code: `SHARES`.

### 6.6 Receipt allocation priority
The system's intended priority is:

```text
1. Mandatory levies
2. Onboarding obligations
3. Required Share Capital
4. Due interest-free loan installment(s)
5. Due Internal Business installment(s)
6. Member-directed extra loan/business prepayment
7. Target Savings / other explicit member instruction
8. Residual to Ordinary Savings
```

Explicit member instructions should be honored when feasible after mandatory obligations. Prepayment above the scheduled amount is allowed and should reduce principal/receivable.

Historical accounting only: the workbook separates member-level `CBN CHARGES` recovery/control amounts from actual `BANK CHARGES` deducted from cooperative bank accounts. Actual deductions are debited to account 5060 and credited against the affected historical bank account; member charge controls are reconciled separately against that expense. The current sender-side policy must not create a deduction in new cooperative receipts or member allocations.

### 6.7 Member loans
- Interest-free.
- Maximum normal loan tenure: **18 months**.
- Principal cap: maximum **2× member savings balance**.
- Salary-backed monthly deduction rule: normal loan + internal business deductions together must not exceed **80% of applicable monthly salary**.
- Member may hold both a normal loan and an internal business obligation simultaneously if the combined monthly deduction remains within 80%.
- Normal loans are generally processed/disbursed near the beginning of the cooperative month after salaries/contributions and executive review.
- A normal-loan applicant must provide salary-account statements covering at least three different months. A committee compliance review must verify the claimed salary and check for interest-based borrowing before approval.
- A finding of interest-based borrowing blocks normal-loan approval. Denial or disciplinary/expulsion action remains a documented committee decision and is not automatic.
- Uploading further statement evidence invalidates an earlier favorable review until the committee reviews the complete, current evidence set again.

### 6.8 Compassion Loan
- Emergency interest-free loan.
- Maximum principal **₦100,000**, regardless of rank/level.
- May be processed outside the normal monthly cycle.

### 6.9 Internal Business
- Cooperative purchases item/asset and resells to member at fixed **10% profit**.
- Maximum repayment tenure **10 months**.
- Counts toward the member's 80% salary deduction cap together with normal loan repayment.
- Business installments support normal payment and voluntary prepayment.

### 6.10 External Business
- Fixed **10% profit**.
- Maximum repayment tenure **5 months**.

## 7. Current test members / configuration

### Member 1 — LASISI AKEEM

```text
member_id: 1
membership_no: COOP-0045
rank: ASI2 - Assistant Superintendent of Immigration 2
rank eligibility salary: ₦233,000.00
actual monthly salary: ₦235,720.59
applicable salary: ₦235,720.59
80% deduction ceiling: approximately ₦188,576.47
```

Canonical accounts configured:

```text
ORD_SAV  COOP-0045-ORD
TGT_SAV  COOP-0045-TGT
SHARES   COOP-0045-SHR
```

Known validated balance after test receipts and historical repair:

```text
Ordinary Savings  ₦582,650.00  (₦577,650 + later ₦5,000 July test)
Target Savings     ₦60,000.00
Share Capital      ₦20,000.00
```

Historical Development Levy state before additional period testing:

```text
July 2026       ₦300 due / ₦300 paid
August 2026     ₦300 due / ₦0 paid
September 2026  ₦300 due / ₦0 paid
Cumulative arrears at September end: ₦600
```

### Member 2 — ISHQ JIMOH

```text
member_id: 2
membership_no: COOP-0001
rank: ACI - Assistant Comptroller of Immigration
rank eligibility salary: ₦295,000.00
actual monthly salary: ₦298,710.60
applicable salary: ₦298,710.60
80% deduction ceiling: approximately ₦238,968.48
```

Canonical accounts repaired/configured:

```text
ORD_SAV
TGT_SAV
SHARES
```

### Member 3 — Amina Ibrahim

```text
member_id: 3
membership_no: COOP-0003
rank: SI - Superintendent of Immigration
applicable salary previously shown: ₦270,000.00
```

This member has been the primary stress-test member for normal loan, internal business, payment prepayment, receipt reversal, period reports, and dashboard reporting.

## 8. Completed backend modules / verified behavior

### Authentication
- Admin login tested successfully in Postman and React.
- JWT-protected routes working.
- Role-based middleware is in use.

### Members
- Member list endpoint used by React.
- Member rank/salary configuration endpoints added:
  - rank options
  - eligibility update
- Member accounts for all 3 current members now use canonical codes.

### Collections / receipts
- Member payment API is working.
- Bank transfer / bank account metadata captured.
- Allocation engine tested with mandatory fees, shares, target savings and residual ordinary savings.
- Member-directed target savings tested: LASISI posted ₦160,000, specified ₦10,000 Target Savings and left Ordinary Savings blank; system allocated ₦10,000 target + ₦150,000 ordinary.
- Receipt reversal tested successfully.
- Reversal creates reversal journal and member ledger reversals.
- Internal business prepayment allocation tested.
- Duplicate `business_installment_payments` INSERT bug was removed.
- Closed-period transaction blocking works.
- Development Levy payment selection now blocks future periods using cooperative period start date.

### Cooperative periods
- Open period API exists and accrues Development Levy.
- Close readiness / period summary API exists.
- Close and authorized reopen flow exists.
- Status history is audited in `cooperative_period_status_history`.
- Period opening code already checks for existing member levy row before insert.
- Unique DB constraint guarantees one monthly levy row per member/period.

### Reporting
Verified report features include:
- Member single-period account statement.
- Multi-period account history JSON.
- Multi-period account history PDF.
- Receipt PDF.
- Period summary.
- Member-period report.
- Management/dashboard summary.
- Bank receipts/reconciliation.
- Cumulative Development Levy arrears in multi-period history.
- Onboarding fees (`registrationFee`, `bylawFee`, `passbookFee`) now appear in multi-period activity and PDF.
- Date rendering was corrected to avoid UTC date shift for period/receipt dates.

### PDF generation
- `pdfkit` installed.
- Official payment receipt PDF is rendering correctly.
- Member account-history PDF is rendering correctly.
- PDFs include cooperative branding, receipt/member information, allocations, balances and verification content.

### Dashboard API
Known successful payload sections:

```text
cooperativePeriod
membership
memberFunds
outstandingObligations
developmentLevy
currentPeriodActivity.receipts
currentPeriodActivity.allocations
currentPeriodActivity.bankReceipts
recentReceipts
```

### Frontend
Completed and working:

```text
Login
Protected routing
Dashboard layout
Sidebar / top bar
Dashboard cards
Recent receipts table
Members list/search
Member details/history
Account history PDF launch
Rank/salary edit form
Collections payment form
Payment method and bank dropdowns
Automatic allocation result panel
Receipt PDF launch
```

## 9. Known / verified API routes

The following routes are known from working frontend/backend code or explicit tests. Some route files contain additional endpoints not enumerated here.

### Authentication

```text
POST /api/auth/login
```

### Members

```text
GET   /api/members
GET   /api/members/options/ranks
PATCH /api/members/:memberId/eligibility
```

### Collections

```text
GET  /api/collections/payment-options
POST /api/collections/member-payment
```

Receipt reversal exists in `collections.js`, but the exact route string should be re-read from source before new client integration.

### Reports

```text
GET /api/reports/members/:memberId/periods/:periodId/account-statement
GET /api/reports/members/:memberId/account-history
GET /api/reports/members/:memberId/account-history/pdf
```

Receipt PDF route is used by the frontend as:

```text
GET /api/reports/receipts/:receiptId/pdf
```

Management dashboard endpoint used by React:

```text
GET /api/dashboard/summary
```

Period/member summary/report endpoints also exist in `reports.js`; inspect route declarations with `Select-String -Pattern "router.get|router.post"` before adding new client calls.

### Cooperative periods
- Open/create period route is in `src/routes/periods.js` and returns message: `Cooperative period opened and Development Levies accrued successfully.`
- Close/reopen/summary endpoints are present and previously tested, but exact HTTP paths should be re-read from `periods.js` before writing new callers.

## 10. Critical recent fixes

### 10.1 Legacy member account codes
Member 2 previously had account type codes `ORD-SAV`, `SHARE`, `TGT-SAV`, which the current collections engine did not recognize. Existing accounts were remapped to canonical types `ORD_SAV`, `SHARES`, `TGT_SAV`.

### 10.2 LASISI historical Development Levy repair
LASISI's first ₦500,000 receipt originally paid two Development Levy rows, including a future period levy. The historical record was repaired:

```text
Feasibility Levy         ₦50
Development Levy        ₦300
Registration Fee      ₦1,000
Bylaw Fee               ₦500
Passbook Fee            ₦500
Share Capital         ₦20,000
Target Savings        ₦50,000
Ordinary Savings     ₦427,650
TOTAL                ₦500,000
```

The removed premature ₦300 future levy was redirected into Ordinary Savings, with receipt allocation, member ledger and journal repaired consistently.

### 10.3 Multi-period report fee omission
Account-history initially omitted Registration/Bylaw/Passbook fees, producing a visible ₦2,000 gap. The report now includes all three.

### 10.4 Cumulative Development Levy arrears
The multi-period report previously showed only the current period's ₦300 outstanding. It now computes cumulative arrears as of each period end:

```text
July ending arrears       ₦0
August ending arrears     ₦300
September ending arrears  ₦600
```

The latest LASISI PDF correctly shows ending Development Levy arrears and total outstanding of ₦600 before the later ₦5,000 savings-only receipt.

### 10.5 Future-period Development Levy guard
In `collections.js`, the levy selection query was changed from selecting every unpaid levy row to joining `cooperative_periods` and requiring:

```sql
cp.start_date <= paymentDate
```

A test payment of ₦5,000 dated 2026-08-18 (still July cooperative period) correctly bypassed August/September levies and went 100% to Ordinary Savings.

## 11. Unresolved / must-verify items

### A. Period-opening journal credit parameter
In `src/routes/periods.js`, the Development Levy accrual income journal insert was observed with four SQL placeholders but only three JS parameters. It must include:

```js
[
    journalId,
    gl["4060"],
    `Development Levy Income - ${periodName}`,
    totalAccrued
]
```

**Status:** user was instructed to fix this. Codex should verify that `totalAccrued` is actually present in the saved source before opening a new test period.

### B. Next-period opening test not yet completed
The intended next test is October 2026:

```text
Period name: October 2026
Start: 2026-10-21
End:   2026-11-20
```

Expected with 3 active members:

```text
newlyAccruedMembers = 3
totalAccrued = ₦900
Dr 1130 = ₦900
Cr 4060 = ₦900
```

Then verify exactly one monthly levy row per active member for 2026/10.

### C. Exact period route URLs
Open/create/close/reopen logic is working, but exact route strings should be read directly from `src/routes/periods.js` before frontend integration. Do not guess them.

### D. Collections front-end payload/response names
The current React `Collections.jsx` assumes response object fields such as `receipt.receiptId`, `receipt.receiptNo`, `receipt.allocations`, etc. This is working in current tests but should be kept synchronized with backend naming if the API is refactored.

### E. Frontend member detail salary display
Rank/salary editing is implemented. Verify the account-history endpoint returns `rankId`, `actualMonthlySalary`, and/or `applicableSalary` if the UI should prepopulate and display them. Earlier report member objects only guaranteed rank code/name.

### F. Loan and Internal Business frontend modules are not yet built
Backend logic exists and has been tested significantly, but dedicated React pages/routes for loan applications/accounts/schedules and internal business management are still pending.

## 12. Next tasks — recommended order

### Priority 1 — seal cooperative period / levy engine
1. Verify `totalAccrued` is supplied in the Development Levy income journal insert in `periods.js`.
2. Run `node --check src/routes/periods.js`.
3. Open October 2026 cooperative period.
4. Verify 3 levy rows, one per active member, ₦300 each.
5. Verify accrual journal Dr 1130 / Cr 4060 = ₦900.
6. Re-run/open logic or authorized reopen and confirm no duplicate levy rows are created.
7. Test a payment dated before October start and confirm October levy is invisible to allocation.

### Priority 2 — Loans frontend
Build:

```text
pages/Loans.jsx
pages/LoanDetails.jsx
components/LoanEligibilityCard.jsx
components/LoanScheduleTable.jsx
```

Features:
- searchable member selection
- applicable salary and 80% deduction ceiling
- savings balance and 2× principal cap
- current loan + internal business monthly deduction
- maximum allowable new installment
- normal vs compassion loan product
- application, approval status, disbursement, schedule, prepayment/history

### Priority 3 — Internal Business frontend
Build screens for:
- member selection
- item description
- cost price
- fixed 10% profit calculation
- selling price
- tenure up to 10 months
- salary-cap validation
- approval
- installment schedule
- payment/prepayment history

### Priority 4 — Cooperative Periods frontend
Build a page to:
- list periods
- open next period
- show accrued levy counts/totals
- close readiness
- close period
- authorized reopen with reason
- show status history

### Priority 5 — Reports center
Expose existing reports in React:
- member period statement
- account history
- receipt PDF
- period summary
- outstanding/arrears report
- bank reconciliation
- trial balance
- loan/business schedules

### Priority 6 — operational hardening
- Add idempotency protection for external bank references where appropriate.
- Validate duplicate receipt/reference scenarios explicitly.
- Add automated API tests for payment allocation priority.
- Add transaction rollback tests.
- Add authorization tests by role.
- Audit all monetary arithmetic for decimal/rounding consistency.
- Add structured logging and production-safe error responses.

## 13. Development / debugging commands

### Backend

```powershell
cd C:\CooperativeSystem\backend
node --check src\routes\collections.js
node --check src\routes\periods.js
node --check src\routes\reports.js
node src\server.js
```

Backend health/root response currently returns:

```json
{
  "success": true,
  "message": "Cooperative Management System API"
}
```

### Frontend

```powershell
cd C:\CooperativeSystem\frontend
npm run dev
npm run build
```

Typical local frontend URL:

```text
http://localhost:5173
```

### Useful PowerShell source inspection

```powershell
Select-String -Path src\routes\*.js -Pattern "member_monthly_levies" -Context 15,35
Select-String -Path src\routes\reports.js -Pattern "account-history" -Context 5,20
Select-String -Path src\routes\periods.js -Pattern "Development Levies accrued successfully" -Context 15,30
```

## 14. Guardrails for Codex

1. **Do not rewrite working modules wholesale.** Prefer narrow patches and re-test the affected accounting path.
2. **Do not edit financial history directly unless necessary.** If a historical repair is unavoidable, reconcile receipt allocation, member ledger, journal line items and related status records in one DB transaction.
3. **Never guess route paths.** Read the actual router declaration first.
4. **Never guess schema fields.** Use `DESCRIBE`/`SHOW CREATE TABLE` when uncertain.
5. **Every posted receipt must reconcile:** receipt amount = sum of allocations; journal debits = journal credits.
6. **Never pay future Development Levies.** Respect cooperative period start date.
7. **Never charge Feasibility/Fine Levy more than once per member per cooperative period.**
8. **Never exceed Share Capital cap of ₦20,000.**
9. **Normal loans remain interest-free.** No interest accrual, interest income, APR, or interest-bearing schedule logic.
10. **Loan + Internal Business monthly deductions must stay within 80% of applicable salary.**
11. **Normal loan principal cannot exceed 2× savings.**
12. **Compassion Loan cannot exceed ₦100,000.**
13. **Internal Business profit is fixed at 10% and max 10 months; External Business 10% and max 5 months.**
14. Run syntax/build checks before restarting services.
15. Keep test and repair steps auditable.

## 15. Immediate Codex starting point

Before making any new feature changes, Codex should do this exact sequence:

```text
1. Open src/routes/periods.js.
2. Verify the Development Levy income journal INSERT includes totalAccrued as the fourth parameter.
3. Run node --check src/routes/periods.js.
4. Read the actual open-period route declaration and request body schema.
5. Open October 2026 (2026-10-21 to 2026-11-20).
6. Query member_monthly_levies for period_year=2026, period_month=10.
7. Confirm exactly 3 rows, each due ₦300, unpaid.
8. Verify journal Dr 1130 ₦900 / Cr 4060 ₦900.
9. Confirm rerunning/reopening does not duplicate rows.
10. Only after this passes, begin Loans frontend implementation.
```

---

**End of handoff.** This document captures the verified architecture, rules, schema facts, working modules, recent repairs, unresolved checks, and recommended continuation path as of 18 August 2026.
