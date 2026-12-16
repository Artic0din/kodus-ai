import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';

type CleanupJob = {
    if: string;
    env: Record<string, string>;
    steps: { name?: string; if?: string; run?: string }[];
};

const workflow = load(
    readFileSync(
        join(__dirname, '../../.github/workflows/preview-cleanup.yml'),
        'utf8',
    ),
) as { jobs: { destroy: CleanupJob } };
const job = workflow.jobs.destroy;
const destroy = job.steps.find(
    (step) => step.name === 'Destroy the environment',
)!;

it('excludes fork PRs and guards every step, including the PR comment', () => {
    expect(job.if).toBe(
        'github.event.pull_request.head.repo.full_name == github.repository',
    );
    for (const step of job.steps) {
        expect(step.if).toBe("env.CLEANUP_ENABLED == 'true'");
    }
});

it('skips only when deployment and both Runo settings are absent', () => {
    expect(job.env).toEqual({
        CLEANUP_ENABLED:
            "${{ secrets.OP_SERVICE_ACCOUNT_TOKEN != '' || vars.PREVIEW_RUNO_SERVER != '' || secrets.PREVIEW_RUNO_TOKEN != '' }}",
    });
});

function runDestroy(overrides: Record<string, string> = {}) {
    const stub = 'bun() { printf "%s\\n" "$@"; return "$EXIT_CODE"; }';
    return spawnSync('bash', ['-ec', `${stub}\n${destroy.run}`], {
        encoding: 'utf8',
        env: {
            RUNO: 'bun /runner/runo/bin/runo.ts',
            RUNO_SERVER: 'https://preview.invalid',
            RUNO_TOKEN: 'test-only',
            HEAD_REF: 'fix/preview;echo',
            EXIT_CODE: '0',
            ...overrides,
        },
    });
}

it('destroys every profile of the configured branch without logging credentials', () => {
    expect(destroy).toMatchObject({
        env: {
            RUNO_SERVER: '${{ vars.PREVIEW_RUNO_SERVER }}',
            RUNO_TOKEN: '${{ secrets.PREVIEW_RUNO_TOKEN }}',
            HEAD_REF: '${{ github.event.pull_request.head.ref }}',
        },
    });
    const result = runDestroy();
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout.trim().split('\n')).toEqual([
        '/runner/runo/bin/runo.ts',
        'destroy',
        '--branch',
        'fix/preview;echo',
        '--recipe',
        '.kodus/workspace.preview.yaml',
    ]);
});

it.each(['RUNO_SERVER', 'RUNO_TOKEN'])(
    'fails before invoking runo when previews are enabled but %s is missing',
    (missing) => {
        const result = runDestroy({ [missing]: '' });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(`PREVIEW_${missing} is not configured`);
        expect(result.stdout).toBe('');
    },
);

it('propagates a failed destroy', () => {
    expect(destroy).not.toHaveProperty('continue-on-error');
    expect(runDestroy({ EXIT_CODE: '17' }).status).toBe(17);
});
