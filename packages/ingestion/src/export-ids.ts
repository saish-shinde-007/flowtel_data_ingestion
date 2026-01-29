/**
 * Export event IDs for submission
 */

import { Database } from './database';
import { config, validateConfig } from './config';
import { logger } from './logger';
import * as fs from 'fs';

async function exportEventIds(): Promise<void> {
  validateConfig();
  
  const db = new Database();
  
  try {
    await db.connect();
    
    logger.info('Exporting event IDs...');
    
    const eventIds = await db.getAllEventIds();
    
    logger.info({ count: eventIds.length }, 'Retrieved event IDs');
    
    // Write to file
    const outputPath = '/app/event_ids.txt';
    fs.writeFileSync(outputPath, eventIds.join('\n'));
    
    logger.info({ outputPath, count: eventIds.length }, 'Event IDs exported successfully');
    
  } finally {
    await db.close();
  }
}

exportEventIds().catch(error => {
  logger.error({ error }, 'Failed to export event IDs');
  process.exit(1);
});
