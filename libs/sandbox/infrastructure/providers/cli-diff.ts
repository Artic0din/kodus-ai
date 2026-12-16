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

export async function applyCliDiff(
    diff: string,
    apply: (patch: string) => Promise<number>,
): Promise<void> {
    // Some CLI versions trim the final newline from working-tree diffs.
    const exitCode = await apply(diff.endsWith('\n') ? diff : diff + '\n');
    if (exitCode === 0) return;
    if (exitCode === 1 || exitCode === 128) throw new CliDiffError();
    throw new Error(`Sandbox git apply failed with exit code ${exitCode}`);
}
