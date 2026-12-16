import type { ReviewRange } from '../../types/cli.js';

type ReviewDiffGit = {
    setVerbose(verbose: boolean): void;
    getDiffForFiles(files: string[]): Promise<string>;
    getRevisionDiff(
        target: { commit: string } | { branch: string },
    ): Promise<{ diff: string; range: ReviewRange }>;
    getStagedDiff(): Promise<string>;
    getWorkingTreeDiff(): Promise<string>;
};

export async function resolveReviewDiff({
    files,
    options,
    verbose,
    git,
}: {
    files: string[];
    options: {
        staged?: boolean;
        commit?: string;
        branch?: string;
    };
    verbose?: boolean;
    git: ReviewDiffGit;
}): Promise<{ diff: string; range?: ReviewRange; verboseMessages: string[] }> {
    git.setVerbose(!!verbose);

    const verboseMessages: string[] = [];
    let diff: string;
    let range: ReviewRange | undefined;

    if (files.length > 0) {
        if (verbose) {
            verboseMessages.push(
                `[verbose] Getting diff for specific files: ${files.join(', ')}`,
            );
        }
        diff = await git.getDiffForFiles(files);
    } else if (options.branch || options.commit) {
        const target = options.branch
            ? { branch: options.branch }
            : { commit: options.commit! };
        if (verbose) {
            verboseMessages.push(
                options.branch
                    ? `[verbose] Getting diff for branch: ${options.branch}`
                    : `[verbose] Getting diff for commit: ${options.commit}`,
            );
        }
        ({ diff, range } = await git.getRevisionDiff(target));
    } else if (options.staged) {
        if (verbose) {
            verboseMessages.push('[verbose] Getting staged diff only');
        }
        diff = await git.getStagedDiff();
    } else {
        if (verbose) {
            verboseMessages.push(
                '[verbose] Getting working tree diff (staged + unstaged)',
            );
        }
        diff = await git.getWorkingTreeDiff();
    }

    if (verbose) {
        verboseMessages.push(
            `[verbose] Diff result: ${diff ? `${diff.length} characters` : 'empty'}`,
        );
        if (!diff) {
            verboseMessages.push(
                '[verbose] No changes detected in the requested scope',
            );
        } else {
            const preview = diff.substring(0, 500);
            verboseMessages.push(
                `[verbose] Diff preview:\n${preview}${diff.length > 500 ? '\n... (truncated)' : ''}`,
            );
        }
    }

    return { diff, range, verboseMessages };
}
