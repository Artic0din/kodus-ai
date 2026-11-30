import Setup from "./page";

const jar = new Map<string, string>();
jest.mock("next/headers", () => ({
    cookies: async () => ({
        get: (name: string) =>
            jar.has(name) ? { value: jar.get(name) } : undefined,
    }),
}));
jest.mock("next/navigation", () => ({
    redirect: (path: string) => {
        throw new Error(`redirect:${path}`);
    },
}));
jest.mock("src/core/config/auth", () => ({
    auth: async () => ({ user: { userId: "user-1" } }),
}));

describe("setup resume", () => {
    beforeEach(() => jar.clear());

    it("resumes the step saved for the selected team only", async () => {
        jar.set("setup-last-step-user-1-team-a", "/setup/review-mode");
        jar.set("global-selected-team-id", "team-a");
        await expect(Setup()).rejects.toThrow("redirect:/setup/review-mode");

        jar.set("global-selected-team-id", "team-b");
        await expect(Setup()).rejects.toThrow(
            "redirect:/setup/choose-workspace",
        );
    });
});
