import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();

    vi.stubGlobal("fetch", vi.fn(() => {
        throw new Error("Unexpected network request in frontend test.");
    }));

    vi.spyOn(XMLHttpRequest.prototype, "send")
        .mockImplementation(() => {
            throw new Error("Unexpected XMLHttpRequest in frontend test.");
        });
});

afterEach(() => {
    cleanup();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});