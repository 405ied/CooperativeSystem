import {
    describe,
    it,
    expect,
    beforeEach,
    vi
} from "vitest";

import {
    render,
    screen,
    within,
    waitFor,
    act,
    fireEvent
} from "@testing-library/react";

import userEvent from "@testing-library/user-event";

import Periods from "../pages/Periods";
import api from "../api/api";

import {
    makePeriod,
    makeSummary,
    deferred,
    setTestRole,
    configurePeriodApi
} from "./periodFixtures";

vi.mock("../api/api", () => ({
    default: {
        get: vi.fn(),
        post: vi.fn()
    }
}));

vi.mock("../layouts/DashboardLayout", () => ({
    default: ({ children }) => <main>{children}</main>
}));

const openPeriod = makePeriod(1);

const closedPeriod = makePeriod(1, {
    status: "closed"
});

function statusPanel() {
    return within(
        screen.getByRole("heading", {
            name: "Period Status Management"
        }).closest("section")
    );
}

function closeButton() {
    return statusPanel().getByRole("button", {
        name: "Close period"
    });
}

function reopenButton() {
    return statusPanel().getByRole("button", {
        name: "Reopen period"
    });
}

function reasonInput() {
    return screen.getByLabelText("Audit reason");
}

async function showPeriod({
    role = "Super Administrator",
    period = openPeriod,
    summary = makeSummary(period)
} = {}) {
    setTestRole(role);

    const periods = [period];
    const summaries = new Map([
        [period.periodId, summary]
    ]);

    configurePeriodApi(api, periods, summaries);

    render(<Periods />);

    await screen.findByRole("heading", {
        name: period.periodName
    });

    return {
        user: userEvent.setup(),
        periods,
        summaries
    };
}

function blockedSummary(change) {
    const summary = makeSummary(openPeriod);

    change(summary.closeReadiness);

    return summary;
}

describe("Period administrative controls", () => {
    beforeEach(() => {
        api.get.mockReset();
        api.post.mockReset();
    });

    it("requires an audit reason before closure", async () => {
        await showPeriod();

        expect(closeButton()).toBeDisabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it("rejects whitespace-only audit reasons", async () => {
        const { user } = await showPeriod();

        await user.type(reasonInput(), "   ");

        expect(closeButton()).toBeDisabled();

        await user.click(closeButton());

        expect(api.post).not.toHaveBeenCalled();
    });

    it.each([
        "Super Administrator",
        "Manager",
        "Accountant"
    ])("permits eligible closure for %s", async role => {
        const { user } = await showPeriod({ role });

        await user.type(reasonInput(), "Verified accounts");

        expect(closeButton()).toBeEnabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it.each([
        "President",
        "Financial Secretary",
        "Treasurer",
        "Bus Assistant"
    ])("withholds closure controls from %s", async role => {
        await showPeriod({ role });

        expect(statusPanel().queryByRole("button", {
            name: "Close period"
        })).not.toBeInTheDocument();

        expect(screen.queryByLabelText("Audit reason"))
            .not.toBeInTheDocument();

        expect(api.post).not.toHaveBeenCalled();
    });

    it.each([
        "President",
        "Financial Secretary",
        "Treasurer"
    ])("retains accounting oversight for %s", async role => {
        await showPeriod({ role });

        expect(screen.getByRole("heading", {
            name: "Receipt Allocation Reconciliation"
        })).toBeInTheDocument();

        expect(screen.getByRole("heading", {
            name: "Receipt Exception Register"
        })).toBeInTheDocument();

        expect(screen.getByRole("heading", {
            name: "Treasury Closure Readiness"
        })).toBeInTheDocument();

        expect(screen.getByRole("button", {
            name: "Refresh Readiness"
        })).toBeEnabled();

        expect(screen.queryByRole("button", {
            name: "Open period"
        })).not.toBeInTheDocument();

        expect(screen.queryByRole("button", {
            name: "Accrue Missing Levies"
        })).not.toBeInTheDocument();

        expect(api.post).not.toHaveBeenCalled();
    });

    it.each([
        "Super Administrator",
        "Manager"
    ])("permits reopening for %s", async role => {
        const { user } = await showPeriod({
            role,
            period: closedPeriod
        });

        expect(reopenButton()).toBeDisabled();

        await user.type(reasonInput(), "Authorized correction");

        expect(reopenButton()).toBeEnabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it.each([
        "Accountant",
        "President",
        "Financial Secretary",
        "Treasurer"
    ])("withholds reopening from %s", async role => {
        await showPeriod({
            role,
            period: closedPeriod
        });

        expect(statusPanel().queryByRole("button", {
            name: "Reopen period"
        })).not.toBeInTheDocument();

        expect(api.post).not.toHaveBeenCalled();
    });

    it.each([
        ["overall readiness", r => { r.ready = false; }],
        ["receipt readiness", r => {
            r.receiptAllocation.ready = false;
        }],
        ["Treasury readiness", r => {
            r.treasury.ready = false;
        }],
        ["ordinary blockers", r => {
            r.blockers = ["Outstanding requirement"];
        }],
        ["structured blockers", r => {
            r.structuredBlockers = [{
                code: "TEST_BLOCKER",
                message: "Outstanding requirement"
            }];
        }],
        ["missing structured blockers", r => {
            delete r.structuredBlockers;
        }],
        ["missing receipt readiness", r => {
            delete r.receiptAllocation;
        }],
        ["missing Treasury readiness", r => {
            delete r.treasury;
        }]
    ])("blocks closure for invalid %s", async (_, change) => {
        const { user } = await showPeriod({
            summary: blockedSummary(change)
        });

        await user.type(reasonInput(), "Attempted closure");

        expect(closeButton()).toBeDisabled();

        await user.click(closeButton());

        expect(api.post).not.toHaveBeenCalled();
    });

    it("submits a trimmed audit reason to the correct period", async () => {
        const { user, periods, summaries } = await showPeriod();

        api.post.mockImplementation(async () => {
            periods[0] = closedPeriod;

            summaries.set(
                1,
                makeSummary(closedPeriod)
            );

            return {
                data: {
                    message: "Synthetic closure successful"
                }
            };
        });

        await user.type(
            reasonInput(),
            "  Accounts verified  "
        );

        await user.click(closeButton());

        expect(await screen.findByText(
            "Synthetic closure successful"
        )).toBeInTheDocument();

        await waitFor(() => {
            expect(reopenButton()).toBeDisabled();
        });

        expect(api.post).toHaveBeenCalledTimes(1);

        expect(api.post).toHaveBeenCalledWith(
            "/periods/1/close",
            { reason: "Accounts verified" }
        );
    });

    it("submits reopening to the correct endpoint", async () => {
        const { user, periods, summaries } = await showPeriod({
            period: closedPeriod
        });

        api.post.mockImplementation(async () => {
            periods[0] = openPeriod;

            summaries.set(
                1,
                makeSummary(openPeriod)
            );

            return {
                data: {
                    message: "Synthetic reopening successful"
                }
            };
        });

        await user.type(
            reasonInput(),
            "Approved accounting correction"
        );

        await user.click(reopenButton());

        await screen.findByText(
            "Synthetic reopening successful"
        );

        await waitFor(() => {
            expect(closeButton()).toBeDisabled();
        });

        expect(api.post).toHaveBeenCalledTimes(1);

        expect(api.post).toHaveBeenCalledWith(
            "/periods/1/reopen",
            { reason: "Approved accounting correction" }
        );
    });

    it("prevents duplicate closure submissions", async () => {
        const { user, periods, summaries } = await showPeriod();
        const pending = deferred();

        api.post.mockReturnValue(pending.promise);

        await user.type(reasonInput(), "Verified accounts");

        const button = closeButton();

        act(() => {
            fireEvent.click(button);
            fireEvent.click(button);
            fireEvent.click(button);
        });

        expect(api.post).toHaveBeenCalledTimes(1);

        expect(screen.getByRole("button", {
            name: "Processing..."
        })).toBeDisabled();

        expect(reasonInput()).toBeDisabled();

        expect(screen.getByRole("button", {
            name: /Test Period 1/
        })).toBeDisabled();

        periods[0] = closedPeriod;

        summaries.set(
            1,
            makeSummary(closedPeriod)
        );

        await act(async () => {
            pending.resolve({
                data: {
                    message: "Synthetic closure completed"
                }
            });

            await pending.promise;
        });

        await waitFor(() => {
            expect(reopenButton()).toBeDisabled();
        });

        expect(api.post).toHaveBeenCalledTimes(1);
    });

    it("refreshes readiness after a rejected closure", async () => {
        const { user, summaries } = await showPeriod();

        api.post.mockImplementation(async () => {
            summaries.set(
                1,
                blockedSummary(r => {
                    r.ready = false;
                    r.blockers = [
                        "New accounting discrepancy detected"
                    ];
                })
            );

            throw {
                response: {
                    status: 409,
                    data: {
                        message: "Synthetic closure rejected"
                    }
                }
            };
        });

        await user.type(reasonInput(), "Accounts verified");

        api.get.mockClear();

        await user.click(closeButton());

        expect(await screen.findByText(
            "Synthetic closure rejected"
        )).toBeInTheDocument();

        expect(screen.getByText(
            "New accounting discrepancy detected"
        )).toBeInTheDocument();

        expect(closeButton()).toBeDisabled();
        expect(reasonInput()).toHaveValue("");

        expect(api.get).toHaveBeenCalledWith("/periods");
        expect(api.get).toHaveBeenCalledWith("/periods/1/summary");
        expect(api.get).toHaveBeenCalledWith("/periods/1/history");

        expect(api.post).toHaveBeenCalledTimes(1);
    });

    it("blocks opening while the initial calendar is loading", async () => {
        setTestRole("Super Administrator");

        const pending = deferred();

        configurePeriodApi(api, [openPeriod]);

        const originalGet = api.get.getMockImplementation();

        api.get.mockImplementation(url => {
            if (url === "/periods") {
                return pending.promise;
            }

            return originalGet(url);
        });

        render(<Periods />);

        const button = screen.getByRole("button", {
            name: "Open period"
        });

        expect(button).toBeDisabled();

        fireEvent.submit(button.closest("form"));

        expect(api.post).not.toHaveBeenCalled();

        await act(async () => {
            pending.resolve({
                data: { periods: [openPeriod] }
            });

            await pending.promise;
        });

        await screen.findByRole("heading", {
            name: "Test Period 1"
        });

        expect(api.post).not.toHaveBeenCalled();
    });

    it("uses the selected period for missing levy accrual", async () => {
        const { user } = await showPeriod();

        api.post.mockResolvedValue({
            data: {
                cooperativePeriod: openPeriod,
                developmentLevy: {
                    newlyAccruedMembers: 0,
                    totalAccrued: "0.00"
                }
            }
        });

        await user.click(screen.getByRole("button", {
            name: "Accrue Missing Levies"
        }));

        expect(await screen.findByText(
            "No missing development levies were found for this period."
        )).toBeInTheDocument();

        await waitFor(() => {
            expect(screen.getByRole("button", {
                name: "Accrue Missing Levies"
            })).toBeEnabled();
        });

        expect(api.post).toHaveBeenCalledTimes(1);

        expect(api.post).toHaveBeenCalledWith(
            "/periods/open",
            {
                periodYear: 2025,
                periodMonth: 1
            }
        );
    });
});