import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Page,
  Card,
  Box,
  IndexTable,
  Badge,
  Text,
  Button,
  Filters,
  Select,
  EmptyState,
  Banner,
  SkeletonBodyText,
  Pagination,
} from '@shopify/polaris';
import { api } from '../api.js';
import { formatINR, formatDate } from '../format.js';
import InvoiceUpload from '../components/InvoiceUpload.jsx';

const STATUS_TONE = { open: 'attention', closed: 'success', cancelled: 'critical' };

export default function PurchaseOrders() {
  const navigate = useNavigate();
  const location = useLocation();
  const [pos, setPos] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState(null);
  const [uploadPO, setUploadPO] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (statusFilter) params.set('status', statusFilter);
      const data = await api.get(`/purchase-orders?${params.toString()}`);
      setPos(data.data);
      setTotalPages(data.totalPages || 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    setError(null);
    try {
      await api.post('/purchase-orders/sync');
      setPage(1);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setSyncing(false);
    }
  }, [load]);

  const onReconciled = useCallback(
    (recId) => {
      setUploadPO(null);
      navigate({ pathname: `/reconciliation/${recId}`, search: location.search });
    },
    [navigate, location.search]
  );

  const resourceName = { singular: 'purchase order', plural: 'purchase orders' };

  const rowMarkup = pos.map((po, index) => (
    <IndexTable.Row id={po.id} key={po.id} position={index}>
      <IndexTable.Cell>
        <Text as="span" fontWeight="semibold">
          {po.shopifyPONumber}
        </Text>
      </IndexTable.Cell>
      <IndexTable.Cell>{po.supplierName}</IndexTable.Cell>
      <IndexTable.Cell>{po._count?.lineItems ?? 0}</IndexTable.Cell>
      <IndexTable.Cell>{formatINR(po.totalAmount)}</IndexTable.Cell>
      <IndexTable.Cell>{formatDate(po.orderedAt)}</IndexTable.Cell>
      <IndexTable.Cell>
        <Badge tone={STATUS_TONE[po.status] || 'new'}>{po.status}</Badge>
      </IndexTable.Cell>
      <IndexTable.Cell>
        <Button
          size="slim"
          onClick={() => setUploadPO(po)}
        >
          Match invoice
        </Button>
      </IndexTable.Cell>
    </IndexTable.Row>
  ));

  return (
    <Page
      title="Purchase Orders"
      primaryAction={{ content: 'Sync POs now', onAction: syncNow, loading: syncing }}
    >
      {error && (
        <Banner tone="critical" title="Error" onDismiss={() => setError(null)}>
          <p>{error}</p>
        </Banner>
      )}

      <Card padding="0">
        <Filters
          queryValue=""
          filters={[
            {
              key: 'status',
              label: 'Status',
              filter: (
                <Select
                  label="Status"
                  labelHidden
                  options={[
                    { label: 'All', value: '' },
                    { label: 'Open', value: 'open' },
                    { label: 'Closed', value: 'closed' },
                    { label: 'Cancelled', value: 'cancelled' },
                  ]}
                  value={statusFilter}
                  onChange={(v) => {
                    setStatusFilter(v);
                    setPage(1);
                  }}
                />
              ),
              shortcut: true,
            },
          ]}
          onQueryChange={() => {}}
          onQueryClear={() => {}}
          onClearAll={() => {
            setStatusFilter('');
            setPage(1);
          }}
        />

        {loading ? (
          <Box padding="400">
            <SkeletonBodyText lines={6} />
          </Box>
        ) : pos.length === 0 ? (
          <EmptyState
            heading="No purchase orders found"
            action={{ content: 'Sync from Shopify', onAction: syncNow }}
            image="https://cdn.shopify.com/s/files/1/0262/4071/2726/files/emptystate-files.png"
          >
            <p>Click Sync to import your purchase orders from Shopify.</p>
          </EmptyState>
        ) : (
          <IndexTable
            resourceName={resourceName}
            itemCount={pos.length}
            selectable={false}
            headings={[
              { title: 'PO Number' },
              { title: 'Supplier' },
              { title: 'Items' },
              { title: 'Total' },
              { title: 'Ordered' },
              { title: 'Status' },
              { title: 'Actions' },
            ]}
          >
            {rowMarkup}
          </IndexTable>
        )}
      </Card>

      {totalPages > 1 && (
        <Box padding="400">
          <Pagination
            hasPrevious={page > 1}
            onPrevious={() => setPage((p) => Math.max(1, p - 1))}
            hasNext={page < totalPages}
            onNext={() => setPage((p) => Math.min(totalPages, p + 1))}
            label={`Page ${page} of ${totalPages}`}
          />
        </Box>
      )}

      <InvoiceUpload
        open={!!uploadPO}
        purchaseOrder={uploadPO}
        onClose={() => setUploadPO(null)}
        onReconciled={onReconciled}
      />
    </Page>
  );
}
