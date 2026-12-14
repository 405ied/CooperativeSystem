const { toKobo, fromKobo } = require("./cashCustody");

function analyseTreasuryCashBook(report) {
    if (!report || !Array.isArray(report.transactions)) {
        throw new Error("Invalid Treasury Cash Book report.");
    }

    let withdrawals = 0n;
    let expenditure = 0n;
    let bankReturns = 0n;
    let otherCashIn = 0n;
    let otherCashOut = 0n;

    const categories = new Map();
    const banks = new Map();

    const reviewCounts = {
        pending: 0,
        reviewed: 0,
        queried: 0,
        unclassified: 0
    };

    function getBank(name) {
        if (!banks.has(name)) {
            banks.set(name, {
                withdrawals: 0n,
                returns: 0n,
                transactionCount: 0
            });
        }

        return banks.get(name);
    }

    for (const record of report.transactions) {
        const cashIn = toKobo(record.cash_in);
        const cashOut = toKobo(record.cash_out);

        if (cashIn < 0n || cashOut < 0n) {
            throw new Error("Negative cash movement detected.");
        }

        const status = record.review_status;

        if (
            status === "pending" ||
            status === "reviewed" ||
            status === "queried"
        ) {
            reviewCounts[status]++;
        } else {
            reviewCounts.unclassified++;
        }

        switch (record.transaction_type) {
            case "bank_withdrawal": {
                withdrawals += cashIn;
                otherCashOut += cashOut;

                const bank = getBank(
                    record.bank_account || "Unspecified bank"
                );

                bank.withdrawals += cashIn;
                bank.transactionCount++;

                break;
            }

            case "expense": {
                expenditure += cashOut;
                otherCashIn += cashIn;

                const category =
                    record.category_name || "Unclassified expenditure";

                const current = categories.get(category) || {
                    amount: 0n,
                    transactionCount: 0
                };

                current.amount += cashOut;
                current.transactionCount++;

                categories.set(category, current);

                break;
            }

            case "bank_return": {
                bankReturns += cashOut;
                otherCashIn += cashIn;

                const bank = getBank(
                    record.bank_account || "Unspecified bank"
                );

                bank.returns += cashOut;
                bank.transactionCount++;

                break;
            }

            default:
                otherCashIn += cashIn;
                otherCashOut += cashOut;
        }
    }

    const openingBalance = toKobo(report.openingBalance);
    const reportedCashIn = toKobo(report.totalCashIn);
    const reportedCashOut = toKobo(report.totalCashOut);
    const reportedClosing = toKobo(report.closingBalance);

    const calculatedCashIn =
        withdrawals + otherCashIn;

    const calculatedCashOut =
        expenditure + bankReturns + otherCashOut;

    const calculatedClosing =
        openingBalance +
        calculatedCashIn -
        calculatedCashOut;

    if (
        calculatedCashIn !== reportedCashIn ||
        calculatedCashOut !== reportedCashOut ||
        calculatedClosing !== reportedClosing
    ) {
        throw new Error(
            "Treasury analysis does not reconcile with the Cash Book."
        );
    }

    function percentage(amount, total) {
        if (total === 0n) return "0.00";

        const rounded =
            (amount * 10000n + total / 2n) / total;

        return fromKobo(rounded);
    }

    const expenditureAnalysis = Array.from(
        categories.entries()
    ).map(([category, data]) => ({
        category,
        amount: fromKobo(data.amount),
        percentage: percentage(data.amount, expenditure),
        transactionCount: data.transactionCount
    }));

    const bankMovements = Array.from(
        banks.entries()
    ).map(([bank, data]) => ({
        bank,
        withdrawals: fromKobo(data.withdrawals),
        returns: fromKobo(data.returns),
        netTransferToTreasury: fromKobo(
            data.withdrawals - data.returns
        ),
        transactionCount: data.transactionCount
    }));

    return {
        startDate: report.startDate,
        endDate: report.endDate,

        summary: {
            openingBalance: fromKobo(openingBalance),
            bankWithdrawals: fromKobo(withdrawals),
            grossExpenditure: fromKobo(expenditure),
            bankReturns: fromKobo(bankReturns),
            otherCashIn: fromKobo(otherCashIn),
            otherCashOut: fromKobo(otherCashOut),
            totalCashIn: fromKobo(calculatedCashIn),
            totalCashOut: fromKobo(calculatedCashOut),
            netBankTransferToTreasury: fromKobo(
                withdrawals - bankReturns
            ),
            closingBalance: fromKobo(calculatedClosing),
            transactionCount: report.transactions.length
        },

        expenditureAnalysis,
        bankMovements,
        reviewCounts,

        reconciled: true
    };
}

module.exports = {
    analyseTreasuryCashBook
};
