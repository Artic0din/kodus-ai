/**
 * INTEGRATION TEST — WorkflowJobRepository.failStaleByWorkflowType against a
 * real Postgres: proves the SQL UPDATE ... RETURNING transitions only stale
 * PENDING/PROCESSING CLI_CODE_REVIEW rows while leaving fresh, active,
 * future-scheduled, terminal, and other workflowType rows untouched.
 *
 * `updatedAt` is seeded via Postgres `NOW() - interval ...` (matching the real
 * `CURRENT_TIMESTAMP(6)` column default), while `startedAt`/`scheduledAt` use
 * JS Dates (matching `CliReviewJobProcessorService`), so any DB-vs-Node clock
 * mismatch fails this test. Skips locally outside CI if Postgres isn't
 * reachable, like workflow-job.repository.retention.integration.spec.ts.
 */
require('dotenv').config();

import { KodusDataSource } from '@libs/core/infrastructure/database/typeorm/kodus-data-source';

import { ErrorClassification } from '@libs/core/workflow/domain/enums/error-classification.enum';
import { HandlerType } from '@libs/core/workflow/domain/enums/handler-type.enum';
import { JobStatus } from '@libs/core/workflow/domain/enums/job-status.enum';
import { WorkflowType } from '@libs/core/workflow/domain/enums/workflow-type.enum';

import { WorkflowJobRepository } from './workflow-job.repository';
import { InboxMessageModel } from './schemas/inbox-message.model';
import { OutboxMessageModel } from './schemas/outbox-message.model';
import { WorkflowJobModel } from './schemas/workflow-job.model';

const dataSource = new KodusDataSource({
    type: 'postgres',
    host: process.env.TEST_PG_HOST ?? process.env.API_PG_DB_HOST ?? 'localhost',
    port: parseInt(
        process.env.TEST_PG_PORT ?? process.env.API_PG_DB_PORT ?? '5432',
        10,
    ),
    username:
        process.env.TEST_PG_USER ??
        process.env.API_PG_DB_USERNAME ??
        'kodusdev',
    password:
        process.env.TEST_PG_PASSWORD ??
        process.env.API_PG_DB_PASSWORD ??
        'kodusdev',
    database:
        process.env.TEST_PG_DB ?? process.env.API_PG_DB_DATABASE ?? 'kodus_db',
    logging: false,
    synchronize: false,
    entities: [InboxMessageModel, OutboxMessageModel, WorkflowJobModel],
});

const UNREACHABLE = new Set([
    'ECONNREFUSED',
    'ENOTFOUND',
    'EAI_AGAIN',
    'ETIMEDOUT',
]);
const skipIntegration = process.env.SKIP_INTEGRATION === 'true';

(skipIntegration ? describe.skip : describe)(
    'WorkflowJobRepository.failStaleByWorkflowType (integration, real Postgres)',
    () => {
        let canRun = true;
        let repository: WorkflowJobRepository;
        const marker = `stale-cli-it-${process.pid}-${Date.now()}`;

        const insertJob = async (opts: {
            status: JobStatus;
            workflowType?: WorkflowType;
            createdAgeMins?: number;
            updatedAgeMins: number;
            startedAt?: Date | null;
            scheduledAt?: Date | null;
        }) => {
            const [row] = await dataSource.query(
                `INSERT INTO "kodus_workflow"."workflow_jobs"
                    ("correlationId", "workflowType", "handlerType", "status", "createdAt", "updatedAt", "startedAt", "scheduledAt")
                 VALUES (
                    $1,
                    $2,
                    $3,
                    $4,
                    NOW() - make_interval(mins => $5),
                    NOW() - make_interval(mins => $6),
                    $7,
                    $8
                 ) RETURNING "uuid"`,
                [
                    marker,
                    opts.workflowType ?? WorkflowType.CLI_CODE_REVIEW,
                    Object.values(HandlerType)[0],
                    opts.status,
                    opts.createdAgeMins ?? opts.updatedAgeMins,
                    opts.updatedAgeMins,
                    opts.startedAt ?? null,
                    opts.scheduledAt ?? null,
                ],
            );
            return row.uuid as string;
        };

        beforeAll(async () => {
            try {
                await dataSource.initialize();
            } catch (error) {
                if (
                    process.env.CI === 'true' ||
                    !UNREACHABLE.has((error as { code?: string })?.code)
                ) {
                    throw error;
                }
                canRun = false;
                return;
            }
            repository = new WorkflowJobRepository(
                dataSource.getRepository(WorkflowJobModel),
            );
        });

        afterAll(async () => {
            if (dataSource.isInitialized) {
                await dataSource.query(
                    `DELETE FROM "kodus_workflow"."workflow_jobs" WHERE "correlationId" = $1`,
                    [marker],
                );
                await dataSource.destroy();
            }
        });

        it('fails only stale PENDING/PROCESSING CLI_CODE_REVIEW rows and leaves fresh/active/other rows untouched', async () => {
            if (!canRun) return;

            // Isolate the test window far in the past (~10 years) so running
            // against a shared database cannot sweep real recent jobs while
            // still exercising Postgres NOW() vs Node Date clock alignment.
            const TEN_YEARS_MINS = 10 * 365 * 24 * 60;
            const WINDOW_MINS = TEN_YEARS_MINS;
            const WINDOW_MS = WINDOW_MINS * 60_000;
            const minsAgo = (m: number) => new Date(Date.now() - m * 60_000);
            const minsFromNow = (m: number) =>
                new Date(Date.now() + m * 60_000);

            const stalePending = await insertJob({
                status: JobStatus.PENDING,
                updatedAgeMins: WINDOW_MINS + 45,
            });
            const staleProcessing = await insertJob({
                status: JobStatus.PROCESSING,
                updatedAgeMins: WINDOW_MINS + 45,
                startedAt: minsAgo(WINDOW_MINS + 45),
            });
            const freshPending = await insertJob({
                status: JobStatus.PENDING,
                updatedAgeMins: 5,
            });
            const activeProcessing = await insertJob({
                status: JobStatus.PROCESSING,
                createdAgeMins: WINDOW_MINS + 45,
                updatedAgeMins: 10,
                startedAt: minsAgo(10),
            });
            const futureScheduled = await insertJob({
                status: JobStatus.PENDING,
                updatedAgeMins: WINDOW_MINS + 45,
                scheduledAt: minsFromNow(10),
            });
            const completedOld = await insertJob({
                status: JobStatus.COMPLETED,
                updatedAgeMins: WINDOW_MINS + 60,
            });
            const otherWorkflowOld = await insertJob({
                status: JobStatus.PROCESSING,
                workflowType: WorkflowType.CODE_REVIEW,
                updatedAgeMins: WINDOW_MINS + 60,
                startedAt: minsAgo(WINDOW_MINS + 60),
            });

            const lastError =
                'Stale CLI review: CLI_CODE_REVIEW job exceeded 35min without completion';

            const first = await repository.failStaleByWorkflowType({
                workflowType: WorkflowType.CLI_CODE_REVIEW,
                statuses: [JobStatus.PENDING, JobStatus.PROCESSING],
                olderThanMs: WINDOW_MS,
                lastError,
                errorClassification: ErrorClassification.PERMANENT,
            });

            const sweptIds = new Set(first.map((r) => r.uuid));
            expect(sweptIds.has(stalePending)).toBe(true);
            expect(sweptIds.has(staleProcessing)).toBe(true);
            expect(sweptIds.has(freshPending)).toBe(false);
            expect(sweptIds.has(activeProcessing)).toBe(false);
            expect(sweptIds.has(futureScheduled)).toBe(false);
            expect(sweptIds.has(completedOld)).toBe(false);
            expect(sweptIds.has(otherWorkflowOld)).toBe(false);

            const rows: Array<{
                uuid: string;
                status: JobStatus;
                lastError: string | null;
                errorClassification: ErrorClassification | null;
                completedAt: Date | null;
            }> = await dataSource.query(
                `SELECT "uuid", "status", "lastError", "errorClassification", "completedAt"
                   FROM "kodus_workflow"."workflow_jobs"
                  WHERE "correlationId" = $1`,
                [marker],
            );
            const byId = new Map(rows.map((r) => [r.uuid, r]));

            for (const id of [stalePending, staleProcessing]) {
                expect(byId.get(id)?.status).toBe(JobStatus.FAILED);
                expect(byId.get(id)?.lastError).toBe(lastError);
                expect(byId.get(id)?.errorClassification).toBe(
                    ErrorClassification.PERMANENT,
                );
                expect(byId.get(id)?.completedAt).not.toBeNull();
            }

            expect(byId.get(freshPending)?.status).toBe(JobStatus.PENDING);
            expect(byId.get(activeProcessing)?.status).toBe(
                JobStatus.PROCESSING,
            );
            expect(byId.get(futureScheduled)?.status).toBe(JobStatus.PENDING);
            expect(byId.get(completedOld)?.status).toBe(JobStatus.COMPLETED);
            expect(byId.get(otherWorkflowOld)?.status).toBe(
                JobStatus.PROCESSING,
            );

            // Second run is idempotent.
            const second = await repository.failStaleByWorkflowType({
                workflowType: WorkflowType.CLI_CODE_REVIEW,
                statuses: [JobStatus.PENDING, JobStatus.PROCESSING],
                olderThanMs: WINDOW_MS,
                lastError,
                errorClassification: ErrorClassification.PERMANENT,
            });
            const secondIds = new Set(second.map((r) => r.uuid));
            expect(secondIds.has(stalePending)).toBe(false);
            expect(secondIds.has(staleProcessing)).toBe(false);
        });
    },
);
