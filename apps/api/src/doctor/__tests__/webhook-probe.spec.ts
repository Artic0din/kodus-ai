jest.mock('@libs/core/log/logger', () => ({
    createLogger: () => ({ log: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));

import { probeWebhookUrl } from '../self-hosted-doctor.service';

describe('probeWebhookUrl', () => {
    const realFetch = global.fetch;
    afterEach(() => {
        global.fetch = realFetch;
    });

    const answering = (status: number, body: string) =>
        jest.fn(async () => new Response(body, { status })) as any;

    it('POSTs an empty payload with no event header, so the webhooks service queues nothing', async () => {
        global.fetch = answering(200, 'Webhook ignored (event not supported)');
        const answer = await probeWebhookUrl(
            'https://api.acme.dev/github/webhook',
            'GITHUB',
        );

        expect(answer).toEqual({
            status: 200,
            body: 'Webhook ignored (event not supported)',
        });
        const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
        expect(url).toBe('https://api.acme.dev/github/webhook');
        expect(init).toMatchObject({ method: 'POST', body: '{}' });
        expect(Object.keys(init.headers)).not.toContain('x-github-event');
    });

    it.each(['http', 'https'])(
        'sends no Azure credential over %s',
        async (protocol) => {
            global.fetch = answering(403, 'Unauthorized');
            const answer = await probeWebhookUrl(
                `${protocol}://api.acme.dev/azure-repos/webhook?token=test-value&route=webhook`,
                'AZURE_REPOS',
            );

            const [url] = (global.fetch as jest.Mock).mock.calls[0];
            expect(new URL(url).searchParams.get('token')).toBeNull();
            expect(new URL(url).searchParams.get('route')).toBe('webhook');
            expect(answer.status).toBe(403);
        },
    );

    it('cancels a large response after reading a bounded preview', async () => {
        const cancel = jest.fn();
        let chunks = 0;
        const stream = new ReadableStream<Uint8Array>({
            pull(controller) {
                controller.enqueue(new Uint8Array(4096).fill(65));
                if (++chunks === 4) controller.close();
            },
            cancel,
        });
        global.fetch = jest.fn(async () => new Response(stream));

        const answer = await probeWebhookUrl(
            'https://api.acme.dev/github/webhook',
            'GITHUB',
        );

        expect(answer.body).toBe('A'.repeat(300));
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(chunks).toBeLessThan(4);
    });
});
