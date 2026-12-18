import { hostname } from 'node:os';
import { Queue } from 'bullmq';
import { PARSE_QUEUE } from '../queue/queue.module';

async function checkWorker() {
  const queue = new Queue(PARSE_QUEUE, {
    connection: { url: process.env.REDIS_URL, maxRetriesPerRequest: 0 },
  });
  try {
    const workers = await queue.getWorkers();
    return workers.some((worker) =>
      worker.rawname?.endsWith(`:w:${hostname()}`),
    );
  } finally {
    await queue.close();
  }
}

void checkWorker().then(
  (ready) => process.exit(ready ? 0 : 1),
  () => process.exit(1),
);
