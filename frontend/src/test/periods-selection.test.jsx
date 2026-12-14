import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
    vi
} from "vitest";

import {
    render,
    screen,
    waitFor,
    act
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

const periodOne = makePeriod(1);
const periodTwo = makePeriod(2);

function periodButton(id) {
    return screen.getByRole("button", {
        name: new RegExp(`Test Period ${id}`)
    });
}

async function waitForPeriod(id) {
    await screen.findByRole("heading", {
        name: `Test Period ${id}`
    });
}

describe("Cooperative Periods selection and readiness", () => {
    beforeEach(() => {
        api.get.mockReset();
        api.post.mockReset();

        setTestRole("Super Administrator");

        configurePeriodApi(api, [periodOne, periodTwo]);
    });

    afterEach(() => {
        expect(api.post).not.toHaveBeenCalled();
    });

    it("loads the operational calendar", async () => {
        render(<Periods />);

        await waitForPeriod(1);

        expect(periodButton(1)).toBeInTheDocument();
        expect(periodButton(2)).toBeInTheDocument();
    });

    it("selects the first period by default", async () => {
        render(<Periods />);

        await waitForPeriod(1);

        expect(periodButton(1))
            .toHaveAttribute("aria-pressed", "true");

        expect(periodButton(2))
            .toHaveAttribute("aria-pressed", "false");
    });

    it("requests summary and history for the selected period", async () => {
        render(<Periods />);

        await waitForPeriod(1);

        expect(api.get).toHaveBeenCalledWith("/periods");
        expect(api.get).toHaveBeenCalledWith("/periods/1/summary");
        expect(api.get).toHaveBeenCalledWith("/periods/1/history");
    });

    it("switches to another period", async () => {
        const user = userEvent.setup();

        render(<Periods />);
        await waitForPeriod(1);

        await user.click(periodButton(2));
        await waitForPeriod(2);

        expect(periodButton(2))
            .toHaveAttribute("aria-pressed", "true");

        expect(screen.queryByRole("heading", {
            name: "Test Period 1"
        })).not.toBeInTheDocument();
    });

    it("clears the audit reason when switching periods", async () => {
        const user = userEvent.setup();

        render(<Periods />);
        await waitForPeriod(1);

        await user.type(
            screen.getByLabelText("Audit reason"),
            "Previous period reason"
        );

        await user.click(periodButton(2));
        await waitForPeriod(2);

        expect(screen.getByLabelText("Audit reason"))
            .toHaveValue("");
    });

    it("refreshes the selected period without changing selection", async () => {
        const user = userEvent.setup();

        render(<Periods />);
        await waitForPeriod(1);

        api.get.mockClear();

        await user.click(screen.getByRole("button", {
            name: "Refresh Readiness"
        }));

        await waitForPeriod(1);

        expect(api.get).toHaveBeenCalledWith("/periods/1/summary");
        expect(api.get).toHaveBeenCalledWith("/periods/1/history");

        expect(periodButton(1))
            .toHaveAttribute("aria-pressed", "true");
    });

    it("clears the audit reason during manual refresh", async () => {
        const user = userEvent.setup();

        render(<Periods />);
        await waitForPeriod(1);

        await user.type(
            screen.getByLabelText("Audit reason"),
            "Old readiness reason"
        );

        await user.click(screen.getByRole("button", {
            name: "Refresh Readiness"
        }));

        await waitForPeriod(1);

        expect(screen.getByLabelText("Audit reason"))
            .toHaveValue("");
    });

    it("ignores an older summary arriving after a newer selection", async () => {
        const user = userEvent.setup();
        const delayed = deferred();

        const originalGet = api.get.getMockImplementation();

        api.get.mockImplementation(url => {
            if (url === "/periods/1/summary") {
                return delayed.promise;
            }

            return originalGet(url);
        });

        render(<Periods />);

        await screen.findByRole("button", {
            name: /Test Period 2/
        });

        await user.click(periodButton(2));
        await waitForPeriod(2);

        await act(async () => {
            delayed.resolve({
                data: { summary: makeSummary(periodOne) }
            });

            await delayed.promise;
        });

        expect(screen.getByRole("heading", {
            name: "Test Period 2"
        })).toBeInTheDocument();

        expect(screen.queryByRole("heading", {
            name: "Test Period 1"
        })).not.toBeInTheDocument();
    });

    it("rejects summary data belonging to a different period", async () => {
        const summaries = new Map([
            [1, makeSummary(periodTwo)]
        ]);

        configurePeriodApi(
            api,
            [periodOne, periodTwo],
            summaries
        );

        render(<Periods />);

        expect(await screen.findByText(
            "Returned period details do not match the selected period."
        )).toBeInTheDocument();

        expect(screen.queryByRole("button", {
            name: "Close period"
        })).not.toBeInTheDocument();
    });

    it("rejects incomplete closure readiness information", async () => {
        const summaries = new Map([
            [1, makeSummary(periodOne, {
                closeReadiness: null
            })]
        ]);

        configurePeriodApi(api, [periodOne], summaries);

        render(<Periods />);

        expect(await screen.findByText(
            "Period closure readiness information is incomplete."
        )).toBeInTheDocument();

        expect(screen.queryByRole("button", {
            name: "Close period"
        })).not.toBeInTheDocument();
    });

    it("handles an empty operational calendar", async () => {
        configurePeriodApi(api, []);

        render(<Periods />);

        expect(await screen.findByText(
            "No cooperative periods have been registered."
        )).toBeInTheDocument();

        expect(screen.queryByRole("button", {
            name: "Close period"
        })).not.toBeInTheDocument();
    });

    it("handles failure to load the period list", async () => {
        api.get.mockRejectedValue(new Error("Synthetic failure"));

        render(<Periods />);

        expect(await screen.findByText(
            "Unable to load cooperative periods."
        )).toBeInTheDocument();
    });

    it("displays status history for the selected period", async () => {
        const histories = new Map([
            [1, [{
                historyId: 101,
                oldStatus: "closed",
                newStatus: "open",
                reason: "Synthetic audit history",
                changedBy: "Test Administrator"
            }]]
        ]);

        configurePeriodApi(
            api,
            [periodOne],
            new Map(),
            histories
        );

        render(<Periods />);

        expect(await screen.findByText(
            "Synthetic audit history"
        )).toBeInTheDocument();

        expect(screen.getByText("Test Administrator"))
            .toBeInTheDocument();
    });

    it("removes stale administrative controls while loading", async () => {
        const user = userEvent.setup();
        const delayed = deferred();

        render(<Periods />);
        await waitForPeriod(1);

        const originalGet = api.get.getMockImplementation();

        api.get.mockImplementation(url => {
            if (url === "/periods/2/summary") {
                return delayed.promise;
            }

            return originalGet(url);
        });

        await user.click(periodButton(2));

        expect(screen.getByText(
            "Loading selected period details..."
        )).toBeInTheDocument();

        expect(screen.queryByRole("button", {
            name: "Close period"
        })).not.toBeInTheDocument();

        await act(async () => {
            delayed.resolve({
                data: { summary: makeSummary(periodTwo) }
            });

            await delayed.promise;
        });

        await waitForPeriod(2);
    });

    it("refreshes updated accounting readiness", async () => {
        const user = userEvent.setup();

        const summaries = new Map();

        configurePeriodApi(api, [periodOne], summaries);

        render(<Periods />);
        await waitForPeriod(1);

        const updated = makeSummary(periodOne);

        updated.closeReadiness.ready = false;
        updated.closeReadiness.blockers = [
            "Synthetic outstanding accounting requirement"
        ];

        summaries.set(1, updated);

        await user.click(screen.getByRole("button", {
            name: "Refresh Readiness"
        }));

        await waitFor(() => {
            expect(screen.getByText(
                "Synthetic outstanding accounting requirement"
            )).toBeInTheDocument();
        });

        expect(screen.getByRole("button", {
            name: "Close period"
        })).toBeDisabled();
    });
});