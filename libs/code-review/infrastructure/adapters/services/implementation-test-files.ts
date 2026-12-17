import type { ISuggestion } from '@libs/platformData/domain/pullRequests/interfaces/pullRequests.interface';

const testPath =
    /(?:^|\/)(?:__tests__|tests?|specs?)\/|(?:^|\/)test_|[._-](?:test|spec)\./i;

const isTest = (path: string) =>
    testPath.test(path) || /Tests?\.[^.]+$/.test(path);

function subject(path: string) {
    return path
        .split('/')
        .pop()!
        .replace(/\.[^.]+$/, '')
        .replace(/^test_/i, '')
        .replace(/(?:[._-](?:test|spec)|Tests?)$/, '')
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
    if (!name) return [];
    return files.filter(({ filename }) => {
        if (filename === path || !isTest(filename)) return false;
        const candidate = subject(filename);
        return candidate === name || candidate.startsWith(name + '.');
    });
}
