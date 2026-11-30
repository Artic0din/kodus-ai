import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getTeams } from "@services/teams/fetch";
import { auth } from "src/core/config/auth";
import { TEAM_STATUS } from "src/core/types";
import type { CookieName } from "src/core/utils/cookie";

import { getSetupCookieName } from "./_config/setup-progress-cookie";
import { getStepByPath, SETUP_STEPS } from "./_config/setup-steps";

// Server component: the saved step lives in a cookie, and reading it with the
// client cookie helper during server rendering always came back empty, so
// every visit to /setup was sent to the first step.
export default async function Setup() {
    const [session, teams, cookieStore] = await Promise.all([
        auth(),
        getTeams(),
        cookies(),
    ]);
    const userId = session?.user?.userId;
    // Resolve the team the way useSelectedTeamId() does, since the tracker
    // saves progress under that team.
    const selected = teams?.find(
        (team) =>
            team.uuid ===
            cookieStore.get("global-selected-team-id" satisfies CookieName)
                ?.value,
    );
    const teamId =
        selected?.status === TEAM_STATUS.ACTIVE
            ? selected.uuid
            : teams?.at(0)?.uuid;

    if (userId && teamId) {
        const lastStep = cookieStore.get(
            getSetupCookieName(userId, teamId),
        )?.value;

        // Redirect to the known step path, never to the raw cookie value.
        const step = lastStep ? getStepByPath(lastStep) : undefined;

        if (step) {
            redirect(step.path);
        }
    }

    redirect(SETUP_STEPS[0].path);
}
