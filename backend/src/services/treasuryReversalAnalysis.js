const { toKobo, fromKobo } = require("./cashCustody");

function analyseTreasuryReversals(report) {
    if (!report || !Array.isArray(report.transactions)) {
        throw new Error("Invalid Treasury Cash Book report.");
    }

    let withdrawals = 0n;
    let expenditure = 0n;
    let returns = 0n;

    let withdrawalReversals = 0n;
    let expenditureReversals = 0n;
    let returnReversals = 0n;

    let reversalCashIn = 0n;
    let reversalCashOut = 0n;

    let otherCashIn = 0n;
    let otherCashOut = 0n;

    let reversalCount = 0;

    const categories = new Map();
    const banks = new Map();
    const originalIds = new Set();

    function getCategory(name) {
        if (!categories.has(name)) {
            categories.set(name, {
                gross: 0n,
                reversed: 0n,
                transactionCount: 0,
                reversalCount: 0
            });
        }

        return categories.get(name);
    }

    function getBank(name) {
        if (!banks.has(name)) {
            banks.set(name, {
                withdrawals: 0n,
                returns: 0n,
                withdrawalReversals: 0n,
                returnReversals: 0n,
                transactionCount: 0,
                reversalCount: 0
            });
        }

        return banks.get(name);
    }

    function requireDirection(cashIn, cashOut, direction) {
        const valid = direction === "in"
            ? cashIn > 0n && cashOut === 0n
            : cashOut > 0n && cashIn === 0n;

        if (!valid) {
            throw new Error("Invalid Treasury movement direction.");
        }
    }

    function requireLink(value) {
        if (!/^[1-9]\d*$/.test(String(value ?? ""))) {
            throw new Error("Missing or invalid reversal linkage.");
        }

        return String(value);
    }

    function requiredName(value, message) {
        const name = String(value ?? "").trim();

        if (!name) {
            throw new Error(message);
        }

        return name;
    }

    for (const record of report.transactions) {
        const cashIn = toKobo(record.cash_in);
        const cashOut = toKobo(record.cash_out);

        if (cashIn < 0n || cashOut < 0n) {
            throw new Error("Negative cash movement detected.");
        }

        switch (record.transaction_type) {
            case "bank_withdrawal": {
                requireDirection(cashIn, cashOut, "in");

                withdrawals += cashIn;

                const bank = getBank(
                    record.bank_account || "Unspecified bank"
                );

                bank.withdrawals += cashIn;
                bank.transactionCount++;

                break;
            }

            case "expense": {
                requireDirection(cashIn, cashOut, "out");

                expenditure += cashOut;

                const category = getCategory(
                    record.category_name ||
                    "Unclassified expenditure"
                );

                category.gross += cashOut;
                category.transactionCount++;

                break;
            }

            case "bank_return": {
                requireDirection(cashIn, cashOut, "out");

                returns += cashOut;

                const bank = getBank(
                    record.bank_account || "Unspecified bank"
                );

                bank.returns += cashOut;
                bank.transactionCount++;

                break;
            }

            case "reversal": {
                const originalId = requireLink(
                    record.reversal_of_transaction_id
                );

                const originalJournal = requireLink(
                    record.original_journal_id
                );

                const linkedJournal = requireLink(
                    record.reversal_of_journal_id
                );

                if (originalJournal !== linkedJournal) {
                    throw new Error("Reversal journal linkage mismatch.");
                }

                if (originalIds.has(originalId)) {
                    throw new Error("Duplicate original reversal detected.");
                }

                originalIds.add(originalId);

                const originalAmount = toKobo(
                    record.original_transaction_amount
                );

                if (
                    originalAmount <= 0n ||
                    cashIn + cashOut !== originalAmount
                ) {
                    throw new Error("Reversal amount mismatch.");
                }

                if (
                    !record.original_transaction_date ||
                    record.original_transaction_date >
                        record.transaction_date
                ) {
                    throw new Error("Invalid reversal transaction date.");
                }

                switch (record.original_transaction_type) {
                    case "expense": {
                        requireDirection(cashIn, cashOut, "in");

                        expenditureReversals += cashIn;

                        const category = getCategory(
                            requiredName(
                                record.original_category_name,
                                "Original expenditure category missing."
                            )
                        );

                        category.reversed += cashIn;
                        category.reversalCount++;

                        break;
                    }

                    case "bank_withdrawal": {
                        requireDirection(cashIn, cashOut, "out");

                        withdrawalReversals += cashOut;

                        const bank = getBank(
                            requiredName(
                                record.original_bank_account,
                                "Original bank account missing."
                            )
                        );

                        bank.withdrawalReversals += cashOut;
                        bank.reversalCount++;

                        break;
                    }

                    case "bank_return": {
                        requireDirection(cashIn, cashOut, "in");

                        returnReversals += cashIn;

                        const bank = getBank(
                            requiredName(
                                record.original_bank_account,
                                "Original bank account missing."
                            )
                        );

                        bank.returnReversals += cashIn;
                        bank.reversalCount++;

                        break;
                    }

                    default:
                        throw new Error(
                            "Unsupported original reversal classification."
                        );
                }

                reversalCashIn += cashIn;
                reversalCashOut += cashOut;
                reversalCount++;

                break;
            }

            default:
                otherCashIn += cashIn;
                otherCashOut += cashOut;
        }
    }

    const netWithdrawals =
        withdrawals - withdrawalReversals;

    const netExpenditure =
        expenditure - expenditureReversals;

    const netReturns =
        returns - returnReversals;

    const adjustedNetBankFunding =
        netWithdrawals - netReturns;

    const grossNetBankFunding =
        withdrawals - returns;

    const bankFundingAdjustment =
        adjustedNetBankFunding - grossNetBankFunding;

    const opening = toKobo(report.openingBalance);

    const calculatedCashIn =
        withdrawals + reversalCashIn + otherCashIn;

    const calculatedCashOut =
        expenditure + returns +
        reversalCashOut + otherCashOut;

    const calculatedClosing =
        opening + calculatedCashIn - calculatedCashOut;

    const adjustedClosing =
        opening +
        adjustedNetBankFunding -
        netExpenditure +
        otherCashIn -
        otherCashOut;

    if (
        calculatedCashIn !== toKobo(report.totalCashIn) ||
        calculatedCashOut !== toKobo(report.totalCashOut) ||
        calculatedClosing !== toKobo(report.closingBalance) ||
        adjustedClosing !== calculatedClosing
    ) {
        throw new Error(
            "Reversal-aware analysis does not reconcile with Cash Book."
        );
    }

    function grossPercentage(amount, total) {
        if (total === 0n) return "0.00";

        return fromKobo(
            (amount * 10000n + total / 2n) / total
        );
    }

    const expenditureBreakdown = Array.from(
        categories.entries()
    ).map(([category, data]) => ({
        category,
        grossAmount: fromKobo(data.gross),
        reversalAmount: fromKobo(data.reversed),
        netAmount: fromKobo(data.gross - data.reversed),
        grossPercentage: grossPercentage(
            data.gross,
            expenditure
        ),
        transactionCount: data.transactionCount,
        reversalCount: data.reversalCount
    }));

    const bankBreakdown = Array.from(
        banks.entries()
    ).map(([bank, data]) => ({
        bank,
        grossWithdrawals: fromKobo(data.withdrawals),
        withdrawalReversals: fromKobo(
            data.withdrawalReversals
        ),
        netWithdrawals: fromKobo(
            data.withdrawals - data.withdrawalReversals
        ),
        grossReturns: fromKobo(data.returns),
        returnReversals: fromKobo(data.returnReversals),
        netReturns: fromKobo(
            data.returns - data.returnReversals
        ),
        adjustedNetFunding: fromKobo(
            data.withdrawals -
            data.withdrawalReversals -
            data.returns +
            data.returnReversals
        ),
        transactionCount: data.transactionCount,
        reversalCount: data.reversalCount
    }));

    return {
        summary: {
            grossWithdrawals: fromKobo(withdrawals),
            withdrawalReversals: fromKobo(
                withdrawalReversals
            ),
            netWithdrawals: fromKobo(netWithdrawals),

            grossExpenditure: fromKobo(expenditure),
            expenditureReversals: fromKobo(
                expenditureReversals
            ),
            netExpenditure: fromKobo(netExpenditure),

            grossReturns: fromKobo(returns),
            returnReversals: fromKobo(returnReversals),
            netReturns: fromKobo(netReturns),

            grossNetBankFunding: fromKobo(
                grossNetBankFunding
            ),
            bankFundingAdjustment: fromKobo(
                bankFundingAdjustment
            ),
            adjustedNetBankFunding: fromKobo(
                adjustedNetBankFunding
            ),

            reversalCashIn: fromKobo(reversalCashIn),
            reversalCashOut: fromKobo(reversalCashOut),
            netReversalCashMovement: fromKobo(
                reversalCashIn - reversalCashOut
            ),

            otherCashIn: fromKobo(otherCashIn),
            otherCashOut: fromKobo(otherCashOut),

            openingBalance: fromKobo(opening),
            totalCashIn: fromKobo(calculatedCashIn),
            totalCashOut: fromKobo(calculatedCashOut),
            closingBalance: fromKobo(calculatedClosing),

            reversalCount,
            transactionCount: report.transactions.length
        },

        expenditureBreakdown,
        bankBreakdown,
        reconciled: true
    };
}

module.exports = {
    analyseTreasuryReversals
};