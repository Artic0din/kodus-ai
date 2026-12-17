import type { ISuggestion } from '@libs/platformData/domain/pullRequests/interfaces/pullRequests.interface';

const testPath =
    /(?:^|\/)(?:__tests__|tests?|specs?)\/|(?:^|\/)test_|[._-](?:tests?|spec)\./i;

export const isTest = (path: string) =>
    testPath.test(path) || /Tests?\.[^.]+$/.test(path);

// Compare the path above conventional source/test roots. For colocated
// files without a root, require the same directory.
function scope(path: string) {
    const parts = path.split('/').slice(0, -1);
    const root = parts.findIndex((part) =>
        /^(?:src|app|lib|__tests__|tests?|specs?)$/i.test(part),
    );
    return (root < 0 ? parts : parts.slice(0, root)).join('/');
}

function subject(path: string) {
    return path
        .split('/')
        .pop()!
        .replace(/\.[^.]+$/, '')
        .replace(/^test_/i, '')
        .replace(/(?:[._-](?:tests?|spec)|Tests?)$/, '')
        .replace(/\.(?:service|stage|controller)$/, '')
        .toLowerCase();
}

export function relatedTestFiles<T extends { filename: string }>(
    suggestion: Partial<ISuggestion>,
    files: T[],
): T[] {
    const path = suggestion.relevantFile;
    if (!path || isTest(path)) return [];
    const request = [
        suggestion.oneSentenceSummary,
        suggestion.suggestionContent,
        suggestion.fullExplanation,
    ].join(' ');
    if (
        suggestion.customAgent?.name !== 'Test Quality' &&
        !/\b(?:tests?|testing|untested|coverage|specs?)\b/i.test(request)
    )
        return [];

    const name = subject(path);
    const owner = scope(path);
    if (!name) return [];
    return files.filter(({ filename }) => {
        if (filename === path || !isTest(filename) || scope(filename) !== owner)
            return false;
        const candidate = subject(filename);
        return candidate === name || candidate.startsWith(name + '.');
    });
}
