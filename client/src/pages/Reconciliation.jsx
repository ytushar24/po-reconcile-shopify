import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  Page,
  Card,
  Box,
  Banner,
  Text,
  BlockStack,
  InlineStack,
  Badge,
  Button,
  ButtonGroup,
  ResourceList,
  ResourceItem,
  EmptyState,
  SkeletonBodyText,
} from '@shopify/polaris';
import { api } from '../api.js';
import { formatINR, formatDate } from '../format.js';
import DiscrepancyTable from '../components/DiscrepancyTable.jsx';

const STATUS_TONE = {
  pending: 'attention',
  reviewed: 'info',
  disputed: 'critical',
  approved: 'success',
};

function ReconciliationList() {
  const navigate = useNavigate();
  const location = useLocation();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const data = await api.get('/reconciliation?limit=50');
        setItems(data.data);
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const open = (id) => () => navigate({ pathname: `/reconciliation/${id}`, search: location.search });

  return (
    <Page title="Reconciliations">
      {error && (
        <Banner tone="critical" title="Error">
          <p>{error}</p>
        </Banner>
      )}
      <Card padding="0">
        {loading ? (
          <Box padding="400">
            <SkeletonBodyText lines={5} />
          </Box>
        ) : items.length === 0 ? (
          <EmptyState
            heading="No reconciliations yet"
            action={{
              content: 'Go to purchase orders',
              onAction: () => navigate({ pathname: '/purchase-orders', search: location.search }),
            }}
            image="https://cdn.shopify.com/s/files/1/0262/4071/2726/files/emptystate-files.png"
          >
            <p>Match an invoice to a purchase order to create a reconciliation.</p>
          </EmptyState>
        ) : (
          <ResourceList
            resourceName={{ singular: 'reconciliation', plural: 'reconciliations' }}
            items={items}
            renderItem={(item) => (
              <ResourceItem id={item.id} onClick={open(item.id)}>
                <InlineStack align="space-between" blockAlign="center">
                  <BlockStack gap="050">
                    <Text as="span" fontWeight="semibold">
                      {item.purchaseOrder?.shopifyPONumber || 'Reconciliation'} ·{' '}
                      {item.purchaseOrder?.supplierName || 'Unknown'}
                    </Text>
                    <Text as="span" variant="bodySm" tone="subdued">
                      {item._count?.discrepancies ?? 0} discrepancies · {formatDate(item.createdAt)}
                    </Text>
                  </BlockStack>
                  <InlineStack gap="300" blockAlign="center">
                    <Text as="span" tone={item.totalDifference > 0 ? 'critical' : 'success'}>
                      {formatINR(item.totalDifference)}
                    </Text>
                    <Badge tone={STATUS_TONE[item.status] || 'new'}>{item.status}</Badge>
                  </InlineStack>
                </InlineStack>
              </ResourceItem>
            )}
          />
        )}
      </Card>
    </Page>
  );
}

function ReconciliationDetail({ id }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [rec, setRec] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [updating, setUpdating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get(`/reconciliation/${id}`);
      setRec(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const setStatus = (status) => async () => {
    setUpdating(true);
    try {
      await api.patch(`/reconciliation/${id}`, { status });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setUpdating(false);
    }
  };

  const downloadReport = useCallback(async () => {
    try {
      const res = await api.rawGet(`/reconciliation/${id}/report`);
      if (!res.ok) throw new Error(`Report failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dispute-report-${rec?.purchaseOrder?.shopifyPONumber || id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e.message);
    }
  }, [id, rec]);

  if (loading) {
    return (
      <Page title="Reconciliation" backAction={{ onAction: () => navigate(-1) }}>
        <Card>
          <SkeletonBodyText lines={6} />
        </Card>
      </Page>
    );
  }

  if (error || !rec) {
    return (
      <Page title="Reconciliation" backAction={{ onAction: () => navigate(-1) }}>
        <Banner tone="critical" title="Could not load reconciliation">
          <p>{error || 'Not found'}</p>
        </Banner>
      </Page>
    );
  }

  const overcharged = Number(rec.totalDifference) > 0;
  const discrepancies = rec.discrepancies || [];

  return (
    <Page
      title={`Reconciliation · ${rec.purchaseOrder?.shopifyPONumber || ''}`}
      backAction={{ onAction: () => navigate({ pathname: '/reconciliation', search: location.search }) }}
      titleMetadata={<Badge tone={STATUS_TONE[rec.status] || 'new'}>{rec.status}</Badge>}
    >
      <BlockStack gap="400">
        <Banner
          tone={overcharged ? 'critical' : discrepancies.length === 0 ? 'success' : 'warning'}
          title={
            overcharged
              ? `You are being overcharged by ${formatINR(rec.totalDifference)}`
              : discrepancies.length === 0
                ? 'Invoice matches the purchase order'
                : `Net difference ${formatINR(rec.totalDifference)}`
          }
        >
          {rec.summary && <p>{rec.summary}</p>}
        </Banner>

        <Card>
          <BlockStack gap="300">
            <Text as="h2" variant="headingMd">
              Comparison ({discrepancies.length} discrepancies)
            </Text>
            {discrepancies.length === 0 ? (
              <Text as="p">No discrepancies found.</Text>
            ) : (
              <DiscrepancyTable discrepancies={discrepancies} />
            )}
          </BlockStack>
        </Card>

        <Card>
          <InlineStack align="space-between" blockAlign="center">
            <ButtonGroup>
              <Button variant="primary" onClick={downloadReport}>
                Download dispute report
              </Button>
            </ButtonGroup>
            <ButtonGroup>
              <Button onClick={setStatus('approved')} loading={updating}>
                Mark approved
              </Button>
              <Button tone="critical" onClick={setStatus('disputed')} loading={updating}>
                Mark disputed
              </Button>
            </ButtonGroup>
          </InlineStack>
        </Card>
      </BlockStack>
    </Page>
  );
}

export default function Reconciliation() {
  const { id } = useParams();
  return id ? <ReconciliationDetail id={id} /> : <ReconciliationList />;
}
