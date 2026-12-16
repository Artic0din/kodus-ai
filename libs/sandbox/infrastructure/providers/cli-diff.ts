import type { SandboxRunResult } from '@libs/sandbox/domain/contracts/sandbox.provider';

export class CliDiffError extends Error {
    constructor() {
        super(
            'Could not apply the CLI diff cleanly. Review continued without a sandbox.',
        );
    }
}

// git apply is atomic without --reject. Keep newly added files in the index
// for tools that enumerate tracked paths. Never forward stderr (source text).
export const CLI_APPLY_ARGS = ['apply', '--index', '--whitespace=nowarn'];

// Git uses 128 for both parser errors and failures opening the index or
// patch. Parser diagnostics point at an input line or reject a whole file.
// Providers set LC_ALL=C. Unknown failures stay eligible for retries.
function invalidPatch(stderr: string): boolean {
    return (
        /^error: .*\blines? [0-9]+\b/m.test(stderr) ||
        /^error: (?:No valid patches in input|patch too large|invalid path)/m.test(
            stderr,
        ) ||
        /^error: (?:new file .* depends on old contents|deleted file .* still has contents)/m.test(
            stderr,
        )
    );
}

export async function applyCliDiff(
    diff: string,
    apply: (
        patch: string,
    ) => Promise<Pick<SandboxRunResult, 'exitCode' | 'stderr'>>,
): Promise<void> {
    // Some CLI versions trim the final newline from working-tree diffs.
    const { exitCode, stderr = '' } = await apply(
        diff.endsWith('\n') ? diff : diff + '\n',
    );
    if (exitCode === 0) return;
    if (exitCode === 1 || (exitCode === 128 && invalidPatch(stderr))) {
        throw new CliDiffError();
    }
    throw new Error(`Sandbox git apply failed with exit code ${exitCode}`);
}
