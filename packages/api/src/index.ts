import { Queue } from "bullmq";
import { Redis as IORedis } from "ioredis";
import { getPrisma, loadConfig, DISCOVERY_QUEUE, type DiscoveryJobData } from "@dilaman/shared";
import { buildApp } from "./app.js";

const config = loadConfig();
const prisma = getPrisma(config.databaseUrl);
const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
const queue = new Queue<DiscoveryJobData>(DISCOVERY_QUEUE, { connection });

const app = buildApp({
  prisma,
  enqueue: async (data) => {
    await queue.add("run", data, {
      attempts: 2,
      backoff: { type: "exponential", delay: 5_000 },
    });
  },
});

app.listen({ port: config.port, host: "0.0.0.0" }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
