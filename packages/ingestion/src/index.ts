/**
 * DataSync Event Ingestion Entry Point
 */

import { Ingester } from './ingester';
import { logger } from './logger';

async function main(): Promise<void> {
  const ingester = new Ingester();
  
  try {
    await ingester.run();
    process.exit(0);
  } catch (error) {
    logger.error({ error }, 'Fatal error during ingestion');
    process.exit(1);
  }
}

// Handle uncaught errors
process.on('unhandledRejection', (reason, promise) => {
  logger.error({ reason, promise }, 'Unhandled Rejection');
  process.exit(1);
});

process.on('uncaughtException', (error) => {
  logger.error({ error }, 'Uncaught Exception');
  process.exit(1);
});

main();
