/** @jest-environment jsdom */
import { act, render, screen } from "@testing-library/react";

import { RegisterPageContent } from "./register-page-content";

jest.mock("./oauth", () => ({ OAuthButtons: () => null }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("src/lib/auth/fetchers", () => ({
    checkForEmailExistence: jest.fn(),
    registerUser: jest.fn(),
}));

describe("registration keyboard reveal", () => {
    it("gives a previously fitting form enough space to scroll above the keyboard", () => {
        const original = Object.getOwnPropertyDescriptor(
            window,
            "visualViewport",
        );
        const viewport = Object.assign(new EventTarget(), {
            offsetTop: 0,
            height: window.innerHeight,
            scale: 1,
        });
        Object.defineProperty(window, "visualViewport", {
            configurable: true,
            value: viewport,
        });

        try {
            render(
                <div data-testid="form-scroll" style={{ overflowY: "auto" }}>
                    <RegisterPageContent />
                </div>,
            );
            const scrollArea = screen.getByTestId("form-scroll");
            // The column spans the layout viewport, as on the real page.
            jest.spyOn(scrollArea, "getBoundingClientRect").mockReturnValue(
                new DOMRect(0, 0, 200, window.innerHeight),
            );
            const input = screen.getByRole("textbox", { name: /email/i });
            const inputTop = viewport.height - 50;
            jest.spyOn(input, "getBoundingClientRect").mockReturnValue(
                new DOMRect(0, inputTop, 200, 30),
            );
            input.focus();
            viewport.height -= 250;

            act(() => viewport.dispatchEvent(new Event("resize")));

            expect(scrollArea.style.paddingBottom).toContain("250px");
            expect(scrollArea.scrollTop).toBe(246);

            viewport.height = window.innerHeight;
            act(() => viewport.dispatchEvent(new Event("resize")));

            expect(scrollArea.style.paddingBottom).toBe("");
        } finally {
            if (original)
                Object.defineProperty(window, "visualViewport", original);
            else Reflect.deleteProperty(window, "visualViewport");
        }
    });
    it("reveals a field focused while the keyboard is already open", async () => {
        const original = Object.getOwnPropertyDescriptor(
            window,
            "visualViewport",
        );
        const viewport = Object.assign(new EventTarget(), {
            offsetTop: 0,
            height: window.innerHeight,
            scale: 1,
        });
        Object.defineProperty(window, "visualViewport", {
            configurable: true,
            value: viewport,
        });

        try {
            render(
                <div data-testid="form-scroll" style={{ overflowY: "auto" }}>
                    <RegisterPageContent />
                </div>,
            );
            const scrollArea = screen.getByTestId("form-scroll");
            // The column spans the layout viewport, as on the real page.
            jest.spyOn(scrollArea, "getBoundingClientRect").mockReturnValue(
                new DOMRect(0, 0, 200, window.innerHeight),
            );
            viewport.height -= 250;
            act(() => viewport.dispatchEvent(new Event("resize")));

            const input = screen.getByRole("textbox", { name: /email/i });
            jest.spyOn(input, "getBoundingClientRect").mockReturnValue(
                new DOMRect(0, window.innerHeight - 50, 200, 30),
            );
            await act(async () => {
                input.focus();
                await new Promise((resolve) => requestAnimationFrame(resolve));
            });

            expect(scrollArea.scrollTop).toBe(246);
        } finally {
            if (original)
                Object.defineProperty(window, "visualViewport", original);
            else Reflect.deleteProperty(window, "visualViewport");
        }
    });
});
