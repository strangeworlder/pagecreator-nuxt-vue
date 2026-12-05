import { MemoryKvStore, createFederation } from "@fedify/fedify";
import { NetlifyMessageQueue, createNetlifyQueueHandler } from "@fedify/netlify";
import { PostgresKvStore } from "@fedify/postgres";
import type { AsyncWorkloadConfig } from "@netlify/async-workloads";
import { createAppFederation } from "../../server/federation";
import { getPostgresSql } from "../../server/utils/db";
import { createLazyAsyncWorkloadsClient } from "../../server/utils/netlifyAsyncWorkloads";

const pgSql = getPostgresSql();
const kv = pgSql ? new PostgresKvStore(pgSql) : new MemoryKvStore();
const queue = new NetlifyMessageQueue({
  client: createLazyAsyncWorkloadsClient(),
  orderingKv: kv,
});

export const asyncWorkloadConfig: AsyncWorkloadConfig = {
  events: [queue.eventName],
  maxRetries: 4,
};

export default createNetlifyQueueHandler({
  queue,
  maxRetries: 4,
  federation: () => {
    try {
      return createAppFederation({ kv, queue, manuallyStartQueue: true });
    } catch {
      return createFederation<void>({ kv, queue, manuallyStartQueue: true });
    }
  },
});
