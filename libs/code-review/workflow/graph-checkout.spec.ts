import type { SandboxInstance } from '@libs/sandbox/domain/contracts/sandbox.provider';
import { graphCheckoutFiles } from './graph-checkout';

const baseline = 'a'.repeat(40);
const head = 'b'.repeat(40);

it.each([
    ['src/valid-é.ts', ['src/valid-é.ts']],
    ['src/invalid-\uFFFD.ts', null],
] as const)('uses a full snapshot when a path cannot round-trip (%s)', async (path, expected) => {
    const sandbox = {
        repoDir: '/fixture',
        run: async () => ({
            exitCode: 0,
            stdout: ':100644 100644 0123456 1234567 M\0' + path + '\0\0',
        }),
    } as unknown as SandboxInstance;
    await expect(graphCheckoutFiles(sandbox, baseline, head)).resolves.toEqual(expected);
});
