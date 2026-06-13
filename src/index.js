require('dotenv').config();

const path = require('path');
const express = require('express');
const cors = require('cors');
const session = require('express-session');

const logger = require('./utils/logger');
const authMiddleware = require('./middleware/auth');
const { errorHandler } = require('./middleware/errorHandler');

const authRoutes = require('./routes/auth');
const purchaseOrderRoutes = require('./routes/purchaseOrders');
const supplierRoutes = require('./routes/suppliers');
const invoiceRoutes = require('./routes/invoices');
const reconciliationRoutes = require('./routes/reconciliation');
const dashboardRoutes = require('./routes/dashboard');
const billingRoutes = require('./routes/billing');
const { billingCallbackHandler, billingWebhookHandler } = require('./routes/billing');

const { startPurchaseOrderSyncJob } = require('./jobs/syncPurchaseOrders');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());

// The billing webhook is HMAC-verified against the raw request body, so it must
// be registered with a raw body parser BEFORE the global express.json() parser
// (which would otherwise consume the stream and leave req.body as an object).
app.post('/api/billing/webhook', express.raw({ type: '*/*' }), billingWebhookHandler);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-secret',
    resave: false,
    saveUninitialized: false,
    cookie: { secure: process.env.NODE_ENV === 'production' },
  })
);

// Health check
app.get('/health', (req, res) => res.json({ status: 'ok' }));

// Auth routes (OAuth start + callback) — not behind the session middleware.
app.use('/auth', authRoutes);

// Billing return URL is a top-level browser redirect, so it bypasses the
// session auth middleware (the webhook is registered above, before json()).
app.get('/api/billing/callback', billingCallbackHandler);

// All /api/* routes require a valid shop session.
app.use('/api', authMiddleware);
app.use('/api/purchase-orders', purchaseOrderRoutes);
app.use('/api/suppliers', supplierRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/reconciliation', reconciliationRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/billing', billingRoutes);

// Serve the React frontend (client/dist) for all non-API routes.
// Run `npm run build` inside /client first to produce the dist folder.
const clientDist = path.join(__dirname, '..', 'client', 'dist');
app.use(express.static(clientDist));
app.get('*', (req, res, next) => {
  // Let API 404s fall through to the error handler instead of serving index.html.
  if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) return next();
  res.sendFile(path.join(clientDist, 'index.html'));
});

// Global error handler (must be last).
app.use(errorHandler);

app.listen(PORT, () => {
  logger.info(`PO Reconcile server listening on port ${PORT}`);
  startPurchaseOrderSyncJob();
  logger.info(`PO sync cron scheduled: ${process.env.PO_SYNC_CRON || '0 */6 * * *'}`);
});

module.exports = app;
