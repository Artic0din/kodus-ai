/** @jest-environment jsdom */
import type { ReactNode } from "react";

import "@testing-library/jest-dom";

import type { SecurityScanSchedule } from "@services/security-scans/types";
import { fireEvent, render, screen } from "@testing-library/react";

import { SchedulesButton } from "./schedules-dialog";

const mockSchedule: SecurityScanSchedule = {
    uuid: "schedule-1",
    teamId: "team-1",
    repository: { id: "repo-1", host: "github.com", platform: "github" },
    cadence: "weekly",
    budget: { maxUsd: 10 },
    mode: "incremental",
    enabled: true,
    nextRunAt: "2030-01-01T03:00:00Z",
};

jest.mock("@services/permissions/hooks", () => ({ usePermission: () => true }));
jest.mock("@services/codeManagement/hooks", () => ({
    useGetSelectedRepositories: () => ({ data: [] }),
}));
jest.mock("@services/security-scans/hooks", () => ({
    useSecurityScanSchedules: () => ({
        data: [mockSchedule],
        isLoading: false,
    }),
}));
jest.mock("@services/security-scans/fetch", () => ({}));
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
jest.mock("src/core/providers/auth.provider", () => ({
    useAuth: () => ({ organizationId: "org-1" }),
}));
jest.mock("src/core/providers/permissions.provider", () => ({
    usePermissions: () => ({}),
}));
jest.mock("src/core/providers/selected-team-context", () => ({
    useSelectedTeamId: () => ({ teamId: "team-1" }),
}));
jest.mock("./use-scan-models", () => ({
    useScanModels: () => ({ models: [], routingLabel: "Routing" }),
}));
jest.mock("@components/ui/dropdown-menu", () => ({
    DropdownMenu: ({ children }: { children: ReactNode }) => children,
    DropdownMenuContent: ({ children }: { children: ReactNode }) => children,
    DropdownMenuTrigger: ({ children }: { children: ReactNode }) => children,
    DropdownMenuItem: ({
        children,
        onSelect,
    }: {
        children: ReactNode;
        onSelect: () => void;
    }) => (
        <button type="button" onClick={onSelect}>
            {children}
        </button>
    ),
}));

it("previews the stored next run when an edit keeps the same cadence", () => {
    render(<SchedulesButton />);
    fireEvent.click(screen.getByRole("button", { name: "Schedules" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(
        screen.getByText(/Once saved, the next scan is Tue, Jan 1, 03:00 UTC/),
    ).toBeVisible();
});
