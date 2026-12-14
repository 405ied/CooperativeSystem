import { useEffect, useState } from "react";
import treasuryApi from "../../api/treasuryApi";
import "./ReportingPeriodSelector.css";

function formatDate(value) {
    if (!value) return "";

    return new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC"
    }).format(new Date(`${value}T00:00:00Z`));
}

export default function ReportingPeriodSelector({
    startDate,
    endDate,
    onSelectRange
}) {
    const [periods, setPeriods] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [today, setToday] = useState("");
    const [reload, setReload] = useState(0);

    useEffect(() => {
        let active = true;

        async function loadPeriods() {
            setLoading(true);
            setError("");

            try {
                const data =
                    await treasuryApi.getReportingPeriods();

                if (active) {
                    setPeriods(data.periods || []);
                    setToday(data.today);
                }

            } catch (err) {
                if (active) {
                    setError(
                        err.response?.data?.message ||
                        "Unable to load cooperative periods."
                    );
                }

            } finally {
                if (active) {
                    setLoading(false);
                }
            }
        }

        loadPeriods();

        return () => {
            active = false;
        };

    }, [reload]);

    const availablePeriods = periods.filter(
        period =>
            !period.isFuture &&
            period.reportEndDate
    );

    const selectedPeriod = availablePeriods.find(
        period =>
            period.startDate === startDate &&
            period.reportEndDate === endDate
    );

    const currentPeriod = availablePeriods.find(
        period => period.isCurrent
    );

    function handleSelection(event) {
        const value = event.target.value;

        if (value === "custom") {
            const section = event.currentTarget.closest("section");

            section?.querySelector('input[type="date"]')?.focus();

            return;
        }

        const period = availablePeriods.find(
            item => String(item.periodId) === value
        );

        if (period) {
            onSelectRange(
                period.startDate,
                period.reportEndDate
            );
        }
    }

    return (
        <div className="reporting-period-selector">
            <div className="reporting-period-header">
                <div>
                    <h3>Cooperative Reporting Period</h3>

                    <p>
                        Select a registered accounting period
                        or enter a custom date range below.
                    </p>
                </div>

                {selectedPeriod && (
                    <span
                        className={
                            `reporting-period-badge ${selectedPeriod.status}`
                        }
                    >
                        {selectedPeriod.status === "closed"
                            ? "Closed"
                            : "Open"}
                    </span>
                )}
            </div>

            {loading && (
                <p className="reporting-period-message">
                    Loading cooperative periods...
                </p>
            )}

            {error && (
                <div
                    className="reporting-period-error"
                    role="alert"
                >
                    <span>{error}</span>

                    <button
                        type="button"
                        onClick={() =>
                            setReload(value => value + 1)
                        }
                    >
                        Retry
                    </button>
                </div>
            )}

            {!loading && !error && (
                <>
                    <div className="reporting-period-controls">
                        <label>
                            Reporting period

                            <select
                                value={
                                    selectedPeriod
                                        ? String(selectedPeriod.periodId)
                                        : "custom"
                                }
                                onChange={handleSelection}
                            >
                                <option value="custom">
                                    Custom date range
                                </option>

                                {availablePeriods.map(period => (
                                    <option
                                        key={period.periodId}
                                        value={String(period.periodId)}
                                    >
                                        {period.periodName}
                                        {" | "}
                                        {period.status === "closed"
                                            ? "Closed"
                                            : "Open"}
                                        {period.isCurrent
                                            ? " | Current"
                                            : ""}
                                    </option>
                                ))}
                            </select>
                        </label>

                        {currentPeriod && (
                            <button
                                type="button"
                                className="reporting-period-button"
                                onClick={() =>
                                    onSelectRange(
                                        currentPeriod.startDate,
                                        currentPeriod.reportEndDate
                                    )
                                }
                            >
                                Current Registered Period
                            </button>
                        )}

                        {today && (
                            <button
                                type="button"
                                className="reporting-period-button"
                                onClick={() =>
                                    onSelectRange(
                                        `${today.slice(0, 4)}-01-01`,
                                        today
                                    )
                                }
                            >
                                Calendar Year to Date
                            </button>
                        )}
                    </div>

                    {selectedPeriod && (
                        <div className="reporting-period-details">
                            <div>
                                <span>Official accounting period</span>

                                <strong>
                                    {formatDate(selectedPeriod.startDate)}
                                    {" to "}
                                    {formatDate(selectedPeriod.endDate)}
                                </strong>
                            </div>

                            <div>
                                <span>Applicable reporting range</span>

                                <strong>
                                    {formatDate(selectedPeriod.startDate)}
                                    {" to "}
                                    {formatDate(selectedPeriod.reportEndDate)}
                                </strong>
                            </div>
                        </div>
                    )}

                    {!availablePeriods.length && (
                        <p className="reporting-period-message">
                            No registered reporting periods are
                            available. Use the custom date controls.
                        </p>
                    )}

                    {!currentPeriod && availablePeriods.length > 0 && (
                        <p className="reporting-period-message">
                            No registered period covers today's date.
                            Historical and custom reporting remain available.
                        </p>
                    )}
                </>
            )}
        </div>
    );
}