"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { setCookie } from "cookies-next/client";
import { useAuth } from "src/core/providers/auth.provider";
import { useSelectedTeamId } from "src/core/providers/selected-team-context";

import { getSetupCookieName } from "../_config/setup-progress-cookie";
import { getStepByPath } from "../_config/setup-steps";

export const SetupProgressSaver = () => {
    const pathname = usePathname();
    const { userId } = useAuth();
    const { teamId } = useSelectedTeamId();

    useEffect(() => {
        if (!userId || !teamId) return;

        const matchedStep = getStepByPath(pathname);

        if (matchedStep) {
            setCookie(getSetupCookieName(userId, teamId), matchedStep.path, {
                expires: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30),
            });
        }
    }, [pathname, userId, teamId]);

    return null;
};
