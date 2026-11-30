import { authorizedFetch } from "@services/fetch";

import { getOrganizationMemberLabels, getOrganizationMembers } from "./fetch";

jest.mock("@services/fetch", () => ({ authorizedFetch: jest.fn() }));
jest.mock("@services/organizations/fetch", () => ({
    getOrganizationId: jest.fn(),
}));
jest.mock("src/core/utils/helpers", () => ({
    pathToApiUrl: (path: string) => path,
}));
jest.mock("src/core/utils/self-hosted", () => ({ isSelfHosted: false }));
jest.mock("./utils", () => ({
    billingFetch: jest.fn(),
    billingRequest: jest.fn(),
}));

const fetchMock = authorizedFetch as jest.Mock;
const members = [{ id: 1, name: "Alice" }];

describe("getOrganizationMembers", () => {
    it("keeps complete from the API", async () => {
        fetchMock.mockResolvedValue({ status: "ok", complete: true, members });

        await expect(getOrganizationMembers({ teamId: "t" })).resolves.toEqual({
            status: "ok",
            complete: true,
            members,
        });
    });

    it("keeps the seat holders the API confirmed absent", async () => {
        fetchMock.mockResolvedValue({
            status: "ok",
            complete: true,
            members,
            absentSeatHolderIds: ["77"],
        });

        await expect(getOrganizationMembers({ teamId: "t" })).resolves.toEqual({
            status: "ok",
            complete: true,
            members,
            absentSeatHolderIds: ["77"],
        });
    });

    it("reads a response without complete as incomplete", async () => {
        fetchMock.mockResolvedValue({ status: "ok", members });

        await expect(getOrganizationMembers({ teamId: "t" })).resolves.toEqual({
            status: "ok",
            complete: false,
            members,
        });
    });

    it("reads the legacy array shape as incomplete", async () => {
        fetchMock.mockResolvedValue(members);

        await expect(getOrganizationMembers({ teamId: "t" })).resolves.toEqual({
            status: "ok",
            complete: false,
            members,
        });
    });
});

it("keeps seat labels from smaller successful requests if one batch fails", async () => {
    fetchMock.mockReset();
    const ids = Array.from(
        { length: 65 },
        (_, index) =>
            `00000000-0000-0000-0000-${String(index).padStart(12, "0")}`,
    );
    fetchMock
        .mockResolvedValueOnce({ [ids[0]]: "First label" })
        .mockRejectedValueOnce(new Error("fixture failure"))
        .mockResolvedValueOnce({ [ids[64]]: "Last label" });

    await expect(
        getOrganizationMemberLabels({ teamId: "t", ids }),
    ).resolves.toEqual({
        [ids[0]]: "First label",
        [ids[64]]: "Last label",
    });
    expect(
        fetchMock.mock.calls.map(
            ([, options]) => options.params.ids.split(",").length,
        ),
    ).toEqual([25, 25, 15]);
});
