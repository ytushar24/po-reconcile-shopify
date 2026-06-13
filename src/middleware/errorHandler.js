const logger = require('../utils/logger');

// Wraps an async route handler so thrown/rejected errors reach the error handler.
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// Global error handler — returns consistent JSON: { error, code }.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const status = err.statusCode || err.status || 500;
  logger.error(`${req.method} ${req.originalUrl} -> ${err.message}`, { stack: err.stack });
  res.status(status).json({
    error: err.message || 'Internal Server Error',
    code: err.code || 'INTERNAL_ERROR',
  });
}

module.exports = { errorHandler, asyncHandler };
