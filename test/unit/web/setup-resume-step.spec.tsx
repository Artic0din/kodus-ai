/** @jest-environment jsdom */
import { render, waitFor } from '@testing-library/react';

const mockRedirect = jest.fn((href: string) => {
    throw new Error(`redirect:${href}`);
});
const mockCookies: Record<string, string> = {};
const mockReplace = jest.fn();
const mockRemoveQueries = jest.fn();
const mockSearchParams = new URLSearchParams();
let mockTeamId: string | undefined = 'new-team';
let mockTeams = [
    { uuid: 'onboarded', status: 'active' },
    { uuid: 'new-team', status: 'active' },
];

const mockNavigation = {
    redirect: (href: string) => mockRedirect(href),
    usePathname: () => '/setup',
    useRouter: () => ({ replace: mockReplace }),
    useSearchParams: () => mockSearchParams,
};
jest.mock('next/navigation', () => mockNavigation);
// Local installs can carry separate Next copies at the root and in apps/web.
jest.doMock(
    require.resolve('next/navigation', {
        paths: [`${process.cwd()}/apps/web`],
    }),
    () => mockNavigation,
);
jest.mock('cookies-next/client', () => ({
    getCookie: (name: string) => mockCookies[name],
    getCookies: () => ({ ...mockCookies }),
    setCookie: (name: string, value: string) => {
        mockCookies[name] = value;
    },
    deleteCookie: (name: string) => {
        delete mockCookies[name];
    },
}));
jest.mock('next-auth/react', () => ({
    signOut: async () => ({ url: '/sign-in' }),
}));
jest.mock('@hooks/use-invalidate-queries', () => ({
    useReactQueryInvalidateQueries: () => ({
        removeQueries: mockRemoveQueries,
    }),
}));
jest.mock('src/app/(app)/issues/_constants', () => ({
    deleteFiltersInLocalStorage: jest.fn(),
}));
jest.mock('@components/ui/page', () => ({
    Page: { Root: ({ children }: React.PropsWithChildren) => children },
}));
jest.mock('@components/ui/heading', () => ({
    Heading: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@components/ui/spinner', () => ({ Spinner: () => null }));
jest.mock('src/core/providers/auth.provider', () => ({
    useAuth: () => ({ userId: 'user-1' }),
}));
jest.mock('src/core/providers/selected-team-context', () => ({
    useSelectedTeamId: () => ({ teamId: mockTeamId }),
}));
// The setup page is a server component: it reads the session and cookies on
// the server, with the selected team from the same cookie the client uses.
jest.mock('src/core/config/auth', () => ({
    auth: async () => ({ user: { userId: 'user-1' } }),
}));
const mockHeaders = {
    cookies: async () => ({
        get: (name: string) => {
            const value =
                name === 'global-selected-team-id'
                    ? mockTeamId
                    : mockCookies[name];
            return value === undefined ? undefined : { value };
        },
    }),
};
jest.mock('next/headers', () => mockHeaders);
jest.mock('@services/teams/fetch', () => ({
    getTeams: async () => mockTeams,
}));
jest.doMock(
    require.resolve('next/headers', { paths: [`${process.cwd()}/apps/web`] }),
    () => mockHeaders,
);

const Setup = require('../../../apps/web/src/app/(setup)/setup/page').default;
const SignOut =
    require('../../../apps/web/src/app/(auth)/sign-out/page').default;
const {
    getSetupCookieName,
} = require('../../../apps/web/src/app/(setup)/setup/_config/setup-progress-cookie');

beforeEach(() => {
    for (const key of Object.keys(mockCookies)) delete mockCookies[key];
    mockRedirect.mockClear();
});

it("does not resume another team's setup progress", async () => {
    mockCookies[getSetupCookieName('user-1', 'onboarded')] =
        '/setup/choosing-a-pull-request';
    mockTeamId = 'new-team';

    await expect(Setup()).rejects.toThrow('redirect:/setup/choose-workspace');
});

it("resumes the selected team's own setup progress", async () => {
    mockCookies[getSetupCookieName('user-1', 'new-team')] =
        '/setup/choosing-repositories';
    mockTeamId = 'new-team';

    await expect(Setup()).rejects.toThrow(
        'redirect:/setup/choosing-repositories',
    );
});

it.each([
    ['no team is selected', undefined],
    ['the selected team is gone', 'deleted-team'],
])(
    "resumes the first team's progress when %s, as the tracker saves it",
    async (_, selected) => {
        mockCookies[getSetupCookieName('user-1', 'onboarded')] =
            '/setup/review-mode';
        mockTeamId = selected;

        await expect(Setup()).rejects.toThrow('redirect:/setup/review-mode');
    },
);

it("clears the signed-out user's setup progress even without a selected team", async () => {
    const selected = getSetupCookieName('user-1', 'new-team');
    const otherTeam = getSetupCookieName('user-1', 'other-team');
    const otherUser = getSetupCookieName('user-2', 'new-team');
    mockCookies['setup-last-step-user-1'] = '/setup/choose-workspace';
    mockCookies[selected] = '/setup/choosing-repositories';
    mockCookies[otherTeam] = '/setup/choosing-a-pull-request';
    mockCookies[otherUser] = '/setup/choosing-repositories';
    const originalFetch = globalThis.fetch;
    const session = jest.fn().mockResolvedValue({
        json: async () => ({ user: { userId: 'user-1' } }),
    });
    globalThis.fetch = session;

    try {
        render(<SignOut />);

        await waitFor(() =>
            expect(mockReplace).toHaveBeenCalledWith('/sign-in'),
        );
        expect(mockCookies[selected]).toBeUndefined();
        expect(mockCookies['setup-last-step-user-1']).toBeUndefined();
        expect(mockCookies[otherTeam]).toBeUndefined();
        expect(mockCookies[otherUser]).toBe('/setup/choosing-repositories');
    } finally {
        globalThis.fetch = originalFetch;
    }
});
