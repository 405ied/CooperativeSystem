import { useEffect, useState } from "react";
import treasuryApi from "../../api/treasuryApi";
import ReportingPeriodSelector from "./ReportingPeriodSelector";
import CashBookTraceability from "./CashBookTraceability";
import { printTreasuryCashBook } from "../../utils/treasuryPrint";
import { downloadFile } from "../../utils/downloadFile";

function todayInNigeria() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

function cooperativeMonthStart(today) {
    const [year, month, day] = today.split("-").map(Number);

    return new Date(Date.UTC(
        year,
        month - (day >= 21 ? 1 : 2),
        21
    )).toISOString().slice(0, 10);
}

function money(value) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(
        String(value ?? "")
    );

    if (!match) return "Unavailable";

    const [, sign, whole, fraction = ""] = match;

    return `${sign}₦${BigInt(whole).toLocaleString("en-NG")}.${fraction.padEnd(2, "0")}`;
}

const labels = {
    bank_withdrawal: "Bank withdrawal",
    expense: "Expenditure",
    bank_return: "Bank return",
    cash_receipt: "Cash receipt",
    opening_balance: "Opening balance",
    reversal: "Reversal"
};

export default function CashBook() {
    const today = todayInNigeria();

    const [startDate, setStartDate] = useState(
        () => cooperativeMonthStart(today)
    );

    const [endDate, setEndDate] = useState(today);

    const [request, setRequest] = useState(() => ({
        startDate: cooperativeMonthStart(today),
        endDate: today
    }));

    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [downloadingPdf, setDownloadingPdf] = useState(false);
    const [downloadingExcel, setDownloadingExcel] = useState(false);

    useEffect(() => {
        let active = true;

        async function loadReport() {
            setLoading(true);
            setError("");
            setReport(null);

            try {
                const result = await treasuryApi.getCashBook(
                    request.startDate,
                    request.endDate
                );

                if (active) setReport(result);
            } catch (error) {
                if (active) {
                    setError(
                        error.response?.data?.message ||
                        error.message ||
                        "Unable to generate Cash Book."
                    );
                }
            } finally {
                if (active) setLoading(false);
            }
        }

        loadReport();

        return () => {
            active = false;
        };
    }, [request]);

    async function handleDownloadPdf() {
    if (!report || downloadingPdf) return;

    setDownloadingPdf(true);
    setError("");

    try {
        const blob = await treasuryApi.downloadCashBookPdf(
            report.startDate,
            report.endDate
        );

        if (blob.type !== "application/pdf") {
            throw new Error("The server did not return a PDF document.");
        }

        const filename =
            `Treasury-Cash-Book-${report.startDate}-to-${report.endDate}.pdf`;

        downloadFile(blob, filename);

    } catch (error) {
        let message = error.message || "Unable to download PDF.";

        const responseData = error.response?.data;

        if (responseData instanceof Blob) {
            try {
                const details = JSON.parse(
                    await responseData.text()
                );

                message = details.message || message;
            } catch {
                // Retain the original error message.
            }
        }

        setError(message);

    } finally {
        setDownloadingPdf(false);
    }
}

async function handleDownloadExcel() {
    if (!report || downloadingExcel) {
        return;
    }

    setDownloadingExcel(true);
    setError("");

    try {
        const blob = await treasuryApi.downloadCashBookExcel(
            report.startDate,
            report.endDate
        );

        const expectedType =
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

        if (
            !(blob instanceof Blob) ||
            blob.size === 0 ||
            blob.type !== expectedType
        ) {
            throw new Error(
                "The server did not return a valid Excel workbook."
            );
        }

        const filename =
            `Treasury-Cash-Book-${report.startDate}-to-${report.endDate}.xlsx`;

        downloadFile(blob, filename);

    } catch (error) {
        let message =
            error.message || "Unable to download Treasury Excel report.";

        const responseData = error.response?.data;

        if (responseData instanceof Blob) {
            try {
                const details = JSON.parse(
                    await responseData.text()
                );

                message = details.message || message;

            } catch {
                // Retain the original error message.
            }
        }

        setError(message);

    } finally {
        setDownloadingExcel(false);
    }
}
    function handlePrint() {
    try {
        setError("");
        printTreasuryCashBook(report);
    } catch (error) {
        setError(error.message || "Unable to print report.");
    }
}

    function generateReport(event) {
        event.preventDefault();

        if (
            !startDate ||
            !endDate ||
            startDate > endDate ||
            endDate > today
        ) {
            setError("Select a valid reporting date range.");
            return;
        }

        setRequest({ startDate, endDate });
    }

    function selectRange(start, end) {
        setStartDate(start);
        setEndDate(end);
        setRequest({
            startDate: start,
            endDate: end
        });
    }

    return (
        <section className="dashboard-panel cashbook-report">
            <h3>Treasurer's Cash Book</h3>

            <p>
                Cash receipts, payments and running balances
                derived from posted accounting journals.
            </p>

            <ReportingPeriodSelector
                startDate={startDate}
                endDate={endDate}
                onSelectRange={selectRange}
            />

            <form
                className="reconciliation-form"
                onSubmit={generateReport}
            >
                <div className="reconciliation-fields">
                    <label>
                        Start Date
                        <input
                            type="date"
                            value={startDate}
                            max={today}
                            onChange={e => setStartDate(e.target.value)}
                            required
                        />
                    </label>

                    <label>
                        End Date
                        <input
                            type="date"
                            value={endDate}
                            max={today}
                            onChange={e => setEndDate(e.target.value)}
                            required
                        />
                    </label>
                </div>

                <div className="cashbook-actions">
                    <button
                        type="submit"
                        className="reconciliation-primary"
                        disabled={loading}
                    >
                        {loading ? "Generating..." : "Generate Report"}
                    </button>


                    <button
                        type="button"
                        className="treasury-review-button"
                        onClick={() => selectRange(today, today)}
                    >
                        Today
                    </button>

		    
                </div>
            </form>

            {error && (
                <div role="alert" className="treasury-alert error">
                    {error}
                </div>
            )}

            {loading && <p>Generating Cash Book...</p>}

            {!loading && report &&
                (
                    report.startDate !== startDate ||
                    report.endDate !== endDate
                ) && (
                    <div
                        className="reporting-period-notice"
                        role="status"
                    >
                        <strong>Reporting dates have changed.</strong>
                        <span>
                            Generate a new report to view or export
                            the selected reporting range.
                        </span>
                    </div>
                )}

            {!loading && report &&
                report.startDate === startDate &&
                report.endDate === endDate && (
                <div className="cashbook-results">

                <div className="cashbook-actions">
                    <button
                        type="button"
                        className="reconciliation-primary"
                        onClick={handlePrint}
                >
                    Print / Save as PDF
                </button>

                <button
                    type="button"
                    className="treasury-review-button"
                    onClick={handleDownloadPdf}
                    disabled={downloadingPdf}
                >
                    {downloadingPdf
                        ? "Generating PDF..."
                        : "Download PDF"}
                </button>
                <button
    			type="button"
    			className="treasury-review-button cashbook-excel-button"
    			onClick={handleDownloadExcel}
    			disabled={downloadingExcel}
		    >
    			{downloadingExcel
        			? "Generating Excel..."
        			: "Download Excel"}
		    </button>
            </div>

                    <div className="cashbook-report-heading">
                        <h3>
                            NIS Al-Ameen Interest-Free
                            Multipurpose Cooperative Society
                        </h3>

                        <p>{report.custodyName}</p>

                        <p>
                            Reporting Period: {report.startDate}
                            {" to "}{report.endDate}
                        </p>
                    </div>

                    <div className="cashbook-summary">
                        {[
                            ["Opening Balance", report.openingBalance],
                            ["Total Cash In", report.totalCashIn],
                            ["Total Cash Out", report.totalCashOut],
                            ["Closing Balance", report.closingBalance]
                        ].map(([label, amount]) => (
                            <div
                                className="reconciliation-metric"
                                key={label}
                            >
                                <span>{label}</span>
                                <h2>{money(amount)}</h2>
                            </div>
                        ))}
                    </div>

                    <div className="treasury-table-wrap">
                        <table className="treasury-table cashbook-table">
                            <thead>
                                <tr>
                                    <th>Date</th>
                                    <th>Reference</th>
                                    <th>Particulars</th>
                                    <th>Category / Bank</th>
                                    <th>Cash In</th>
                                    <th>Cash Out</th>
                                    <th>Running Balance</th>
                                    <th>Review Status</th>
                                </tr>
                            </thead>

                            <tbody>
                                <tr className="cashbook-opening">
                                    <td>{report.startDate}</td>
                                    <td>-</td>
                                    <td>Opening Balance</td>
                                    <td>-</td>
                                    <td>-</td>
                                    <td>-</td>
                                    <td>{money(report.openingBalance)}</td>
                                    <td>-</td>
                                </tr>

                                {report.transactions.map(record => (
                                    <tr key={record.journal_id}>
                                        <td>{record.transaction_date}</td>
                                        <td>{record.reference_no}</td>

                                        <td>
                                            <strong>
                                                {labels[record.transaction_type] ||
                                                    record.source_type}
                                            </strong>

                                            <small>{record.description}</small>

                                            <CashBookTraceability
                                                record={record}
                                            />

                                            {record.counterparty && (
                                                <small>{record.counterparty}</small>
                                            )}
                                        </td>

                                        <td>
                                            {record.category_name ||
                                                record.bank_account || "-"}
                                        </td>

                                        <td>{money(record.cash_in)}</td>
                                        <td>{money(record.cash_out)}</td>

                                        <td>
                                            <strong>
                                                {money(record.running_balance)}
                                            </strong>
                                        </td>

                                        <td>
                                            {record.review_status ? (
                                                <span className={
                                                    `treasury-status ${record.review_status}`
                                                }>
                                                    {record.review_status}
                                                </span>
                                            ) : "-"}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>

                            <tfoot>
                                <tr>
                                    <td colSpan={4}>
                                        Totals / Closing Balance
                                    </td>
                                    <td>{money(report.totalCashIn)}</td>
                                    <td>{money(report.totalCashOut)}</td>
                                    <td>{money(report.closingBalance)}</td>
                                    <td>-</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    {report.transactionCount === 0 && (
                        <p>
                            No cash movements within the selected dates.
                            The opening balance is carried forward.
                        </p>
                    )}

                    <p className="cashbook-report-note">
                        {report.transactionCount} accounting entries.
                        Bank withdrawals and returns are transfers,
                        not income or expenditure.
                        Accounting status is determined as of the reporting end date.
                        Subsequent reversals are outside the selected period.
                        Executive review status reflects the current record.
                    </p>
                </div>
            )}
        </section>
    );
}
