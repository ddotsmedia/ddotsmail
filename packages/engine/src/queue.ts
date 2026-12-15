import { Queue, Worker, type Processor } from 'bullmq';
import { Redis } from 'ioredis';

export const SEND_QUEUE = 'email-send';

export type Connection = Redis;

export function createRedis(url: string): Redis {
  // BullMQ requires maxRetriesPerRequest: null on blocking connections.
  return new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true });
}

export function createSendQueue(conn: Connection): Queue {
  return new Queue(SEND_QUEUE, {
    connection: conn,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true, attempts: 1 },
  });
}

/** One job per message. The job id makes enqueueing idempotent while the job is waiting or active. */
export async function enqueueSend(queue: Queue, messageId: string): Promise<void> {
  await queue.add('send', { messageId }, { jobId: `send-${messageId}` });
}

export function createSendWorker(
  conn: Connection,
  processor: Processor<{ messageId: string }>,
  concurrency = 5,
): Worker {
  return new Worker(SEND_QUEUE, processor, { connection: conn, concurrency });
}
