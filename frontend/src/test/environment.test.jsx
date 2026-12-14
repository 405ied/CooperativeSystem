import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

function TestControl() {
    const [count, setCount] = useState(0);

    return (
        <div>
            <p>Count: {count}</p>
            <button onClick={() => setCount(count + 1)}>
                Increment
            </button>
            <button disabled>Restricted action</button>
        </div>
    );
}

describe("Frontend testing environment", () => {
    it("executes basic assertions", () => {
        expect(2 + 2).toBe(4);
    });

    it("provides a simulated browser document", () => {
        expect(document.body).toBeInTheDocument();
    });

    it("renders React components", () => {
        render(<TestControl />);
        expect(screen.getByText("Count: 0")).toBeInTheDocument();
    });

    it("supports user interaction", async () => {
        const user = userEvent.setup();

        render(<TestControl />);

        await user.click(
            screen.getByRole("button", { name: "Increment" })
        );

        expect(screen.getByText("Count: 1")).toBeInTheDocument();
    });

    it("recognizes disabled administrative controls", () => {
        render(<TestControl />);

        expect(
            screen.getByRole("button", {
                name: "Restricted action"
            })
        ).toBeDisabled();
    });

    it("supports local storage", () => {
        localStorage.setItem("test", "development");
        expect(localStorage.getItem("test")).toBe("development");
    });

    it("isolates browser storage between tests", () => {
        expect(localStorage.getItem("test")).toBeNull();
    });

    it("supports mocked asynchronous API responses", async () => {
        const mockApi = vi.fn().mockResolvedValue({
            data: { success: true }
        });

        const result = await mockApi("/periods");

        expect(result.data.success).toBe(true);
        expect(mockApi).toHaveBeenCalledTimes(1);
        expect(mockApi).toHaveBeenCalledWith("/periods");
    });

    it("blocks unexpected fetch requests", () => {
        expect(() => fetch("/unexpected"))
            .toThrow("Unexpected network request");
    });

    it("blocks unexpected XMLHttpRequest submissions", () => {
        const request = new XMLHttpRequest();

        request.open("POST", "/unexpected");

        expect(() => request.send())
            .toThrow("Unexpected XMLHttpRequest");
    });
});