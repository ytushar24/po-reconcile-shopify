const { PrismaClient } = require('@prisma/client');

// Single shared Prisma client across the app. Re-used across hot reloads in dev
// so we don't exhaust the connection pool with new clients on every reload.
const globalForPrisma = globalThis;

const prisma =
  globalForPrisma.__prisma ||
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__prisma = prisma;
}

module.exports = { prisma };
