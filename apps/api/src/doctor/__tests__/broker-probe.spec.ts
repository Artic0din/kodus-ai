import { EventEmitter } from 'node:events';
import * as amqplib from 'amqplib';

import {
    amqpBrokerProbe,
    BROKER_CLOSE_TIMEOUT_MS,
} from '../checks/broker.checks';

jest.mock('amqplib', () => ({ connect: jest.fn() }));

function setup() {
    const destroy = jest.fn();
    const channel = Object.assign(new EventEmitter(), {
        assertQueue: jest.fn(async () => ({ queue: 'doctor-probe' })),
        bindQueue: jest.fn(async () => undefined),
        consume: jest.fn(
            async (_queue: string, _onMessage: (message: unknown) => void) =>
                undefined,
        ),
        publish: jest.fn(),
        close: jest.fn(async () => undefined),
    });
    const connection = Object.assign(new EventEmitter(), {
        connection: { stream: { destroy } },
        createChannel: jest.fn(async () => channel),
        close: jest.fn(async () => undefined),
    });
    jest.mocked(amqplib.connect).mockResolvedValue(
        connection as unknown as amqplib.ChannelModel,
    );
    return { channel, connection, destroy };
}

const stall = () => new Promise<never>(() => undefined);

describe('the dedicated doctor AMQP probe', () => {
    afterEach(() => jest.useRealTimers());

    it.each(['assertQueue', 'bindQueue'] as const)(
        'bounds a stalled %s and closes the underlying connection',
        async (operation) => {
            jest.useFakeTimers();
            const { channel, destroy } = setup();
            channel[operation].mockImplementation(stall);
            const broker = await amqpBrokerProbe.connect('amqp://test.invalid');
            const report = jest.fn();
            void broker.delayedRoundTrip('exchange', 100, 1000).then(report);

            await jest.advanceTimersByTimeAsync(1000);

            expect(report).toHaveBeenCalledWith({ outcome: 'lost' });
            expect(channel.publish).not.toHaveBeenCalled();
            expect(destroy).toHaveBeenCalledTimes(1);
        },
    );

    it('returns the broker alarm when setup has not answered', async () => {
        jest.useFakeTimers();
        const { channel, connection, destroy } = setup();
        channel.bindQueue.mockImplementation(stall);
        const broker = await amqpBrokerProbe.connect('amqp://test.invalid');
        const result = broker.delayedRoundTrip('exchange', 100, 1000);

        await jest.advanceTimersByTimeAsync(0);
        connection.emit('blocked', 'disk alarm');
        await jest.advanceTimersByTimeAsync(1000);

        await expect(result).resolves.toEqual({
            outcome: 'blocked',
            reason: 'disk alarm',
        });
        expect(channel.publish).not.toHaveBeenCalled();
        expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('distinguishes immediate delivery from an honored delay', async () => {
        jest.useFakeTimers();
        const { channel } = setup();
        channel.consume.mockImplementation(async (_queue, onMessage) => {
            setTimeout(() => onMessage({}), 5);
        });
        const broker = await amqpBrokerProbe.connect('amqp://test.invalid');
        const result = broker.delayedRoundTrip('exchange', 100, 1000);

        await jest.advanceTimersByTimeAsync(5);

        await expect(result).resolves.toEqual({ outcome: 'early' });
    });

    it('keeps an observed delivery when the channel stalls during cleanup', async () => {
        jest.useFakeTimers();
        const { channel, destroy } = setup();
        channel.close.mockImplementation(stall);
        channel.consume.mockImplementation(async (_queue, onMessage) => {
            setTimeout(() => onMessage({}), 750);
        });
        const broker = await amqpBrokerProbe.connect('amqp://test.invalid');
        const result = broker.delayedRoundTrip('exchange', 100, 1000);

        await jest.advanceTimersByTimeAsync(1000);

        await expect(result).resolves.toEqual({ outcome: 'arrived' });
        expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('destroys the transport when graceful close stalls without a broker alarm', async () => {
        jest.useFakeTimers();
        const { connection, destroy } = setup();
        connection.close.mockImplementation(stall);
        const broker = await amqpBrokerProbe.connect('amqp://test.invalid');
        const closing = broker.close();
        await jest.advanceTimersByTimeAsync(BROKER_CLOSE_TIMEOUT_MS);
        await closing;

        expect(destroy).toHaveBeenCalledTimes(1);
    });
});
