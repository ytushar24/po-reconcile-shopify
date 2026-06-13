import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Page,
  Layout,
  Card,
  Box,
  Text,
  InlineGrid,
  BlockStack,
  InlineStack,
  Badge,
  Button,
  ResourceList,
  ResourceItem,
  SkeletonBodyText,
  Banner,
  EmptyState,
} from '@shopify/polaris';
import { api } from '../api.js';
import { formatINR, formatDate } from '../format.js';

function MetricCard({ label, value, tone }) {
  return (
    <Card>
      <BlockStack gap="100">
        <Text as="span" variant="bodySm" tone="subdued">
          {label}
        </Text>
        <Text as="p" variant="headingXl" tone={tone}>
          {value}
        </Text>
      </BlockStack>
    </Card>
  );
}

const STATUS_TONE = {
  pending: 'attention',
  reviewed: 'info',
  disputed: 'critical',
  approved: 'success',
};

export default function Dashboard() {
  const navigate = useNavigate();
  const location = useLocation();
  const [metrics, setMetrics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get('/dashboard/metrics');
      setMetrics(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    setError(null);
    try {
      await api.post('/purchase-orders/sync');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setSyncing(false);
    }
  }, [load]);

  const goReconciliation = (id) => () =>
    navigate({ pathname: `/reconciliation/${id}`, search: location.search });

  return (
    <Page
      title="Dashboard"
      primaryAction={{ content: 'Sync POs now', onAction: syncNow, loading: syncing }}
    >
      <Layout>
        {error && (
          <Layout.Section>
            <Banner tone="critical" title="Could not load dashboard" onDismiss={() => setError(null)}>
              <p>{error}</p>
            </Banner>
          </Layout.Section>
        )}

        <Layout.Section>
          {loading ? (
            <Card>
              <SkeletonBodyText lines={4} />
            </Card>
          ) : (
            <InlineGrid columns={{ xs: 1, sm: 2, md: 4 }} gap="400">
              <MetricCard label="Purchase Orders" value={metrics?.totalPOs ?? 0} />
              <MetricCard label="Invoices" value={metrics?.totalInvoices ?? 0} />
              <MetricCard
                label="Overcharges found"
                value={formatINR(metrics?.totalOverchargesFound ?? 0)}
                tone={metrics?.totalOverchargesFound > 0 ? 'critical' : undefined}
              />
              <MetricCard
                label="Reconciliations this month"
                value={metrics?.reconciliationsThisMonth ?? 0}
              />
            </InlineGrid>
          )}
        </Layout.Section>

        <Layout.Section>
          <Card padding="0">
            <Box padding="400">
              <InlineStack align="space-between" blockAlign="center">
                <Text as="h2" variant="headingMd">
                  Recent activity
                </Text>
                {metrics?.topDiscrepancyType && (
                  <Badge tone="warning">{`Top issue: ${metrics.topDiscrepancyType}`}</Badge>
                )}
              </InlineStack>
            </Box>
            {loading ? (
              <Box padding="400">
                <SkeletonBodyText lines={3} />
              </Box>
            ) : metrics?.recentActivity?.length ? (
              <ResourceList
                resourceName={{ singular: 'reconciliation', plural: 'reconciliations' }}
                items={metrics.recentActivity}
                renderItem={(item) => (
                  <ResourceItem id={item.id} onClick={goReconciliation(item.id)}>
                    <InlineStack align="space-between" blockAlign="center">
                      <BlockStack gap="050">
                        <Text as="span" variant="bodyMd" fontWeight="semibold">
                          {item.poNumber || 'Reconciliation'} · {item.supplierName || 'Unknown supplier'}
                        </Text>
                        <Text as="span" variant="bodySm" tone="subdued">
                          {formatDate(item.createdAt)}
                        </Text>
                      </BlockStack>
                      <InlineStack gap="300" blockAlign="center">
                        <Text
                          as="span"
                          variant="bodyMd"
                          tone={item.totalDifference > 0 ? 'critical' : 'success'}
                        >
                          {formatINR(item.totalDifference)}
                        </Text>
                        <Badge tone={STATUS_TONE[item.status] || 'new'}>{item.status}</Badge>
                      </InlineStack>
                    </InlineStack>
                  </ResourceItem>
                )}
              />
            ) : (
              <EmptyState
                heading="No reconciliations yet"
                action={{
                  content: 'View purchase orders',
                  onAction: () => navigate({ pathname: '/purchase-orders', search: location.search }),
                }}
                image="https://cdn.shopify.com/s/files/1/0262/4071/2726/files/emptystate-files.png"
              >
                <p>Upload a supplier invoice and match it to a PO to see results here.</p>
              </EmptyState>
            )}
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
