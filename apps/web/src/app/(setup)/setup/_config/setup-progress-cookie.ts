// Shared by the client tracker that writes the cookie and the server page
// that reads it, so it must not live in a "use client" module.
export const SETUP_LAST_STEP_PREFIX = "setup-last-step";

// Scoped per team: a user setting up an additional team must not resume the
// steps they reached for another team.
export const getSetupCookieName = (userId: string, teamId: string) =>
    `${SETUP_LAST_STEP_PREFIX}-${userId}-${teamId}`;
