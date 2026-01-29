/**
 * Configuration for the DataSync ingestion service
 */

export const config = {
  // API Configuration
  api: {
    baseUrl: process.env.API_BASE_URL || 'http://datasync-dev-alb-101078500.us-east-1.elb.amazonaws.com',
    apiKey: process.env.TARGET_API_KEY || '',
    eventsEndpoint: '/api/v1/events',
    pageSize: 5000, // Maximum allowed by API
    cursorExpiryBuffer: 30, // seconds before cursor expiry to get a new one
  },

  // Database Configuration
  db: {
    connectionString: process.env.DATABASE_URL || 'postgresql://postgres:postgres@postgres:5432/ingestion',
    maxConnections: 10,
  },

  // Rate Limiting Configuration
  rateLimit: {
    maxRetries: 10,
    initialBackoffMs: 1000,
    maxBackoffMs: 60000,
    backoffMultiplier: 2,
  },

  // Ingestion Configuration  
  ingestion: {
    batchSize: 5000, // Events per batch to insert into DB
    progressLogInterval: 10000, // Log progress every 10k events
    targetTotal: 3000000, // Expected total events
  },
};

export function validateConfig(): void {
  if (!config.api.apiKey) {
    throw new Error('TARGET_API_KEY environment variable is required');
  }
}
