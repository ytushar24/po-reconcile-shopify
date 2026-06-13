import { useEffect, useState, useCallback } from 'react';
import {
  Page,
  Card,
  BlockStack,
  InlineStack,
  Text,
  Button,
  Badge,
  Banner,
} from '@shopify/polaris';
import { api } from '../api.js';

const DEV_SHOP = import.meta.env.VITE_DEV_SHOP || 'po-reconcile-dev.myshopify.com';

export default function Settings() {
  const [billing, setBilling] = useState(null);
  const [error, setError] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState(null);
  const [upgrading, setUpgrading] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const data = await api.get('/billing/status');
        setBilling(data);
      } catch {
        // Billing endpoint not available yet — show free-plan defaults.
        setBilling({ plan: 'free', status: 'active', trialDaysLeft: null });
      }
    })();
  }, []);

  const upgrade = useCallback(async (planName) => {
    setUpgrading(true);
    setError(null);
    try {
      const { confirmationUrl } = await api.post('/billing/subscribe', { planName });
      if (!confirmationUrl) throw new Error('No confirmation URL returned');
      // Charge approval must happen at the top level, outside the admin iframe.
      (window.top || window).location.href = confirmationUrl;
    } catch (e) {
      setError(e.message);
      setUpgrading(false);
    }
  }, []);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    setSyncMsg(null);
    setError(null);
    try {
      const res = await api.post('/purchase-orders/sync');
      setSyncMsg(res.message || 'Sync complete');
    } catch (e) {
      setError(e.message);
    } finally {
      setSyncing(false);
    }
  }, []);

  return (
    <Page title="Settings">
      <BlockStack gap="400">
        {error && (
          <Banner tone="critical" title="Error" onDismiss={() => setError(null)}>
            <p>{error}</p>
          </Banner>
        )}

        <Card>
          <BlockStack gap="200">
            <Text as="h2" variant="headingMd">Shop</Text>
            <Text as="p">{DEV_SHOP}</Text>
          </BlockStack>
        </Card>

        <Card>
          <BlockStack gap="200">
            <InlineStack align="space-between" blockAlign="center">
              <Text as="h2" variant="headingMd">Plan</Text>
              <Badge tone={billing?.plan === 'free' ? 'new' : 'success'}>
                {billing?.plan || 'free'}
              </Badge>
            </InlineStack>
            {billing?.trialDaysLeft != null && (
              <Text as="p" tone="subdued">{billing.trialDaysLeft} trial days left</Text>
            )}
            <InlineStack gap="200">
              <Button
                variant="primary"
                loading={upgrading}
                onClick={() => upgrade('growth')}
              >
                Upgrade to Growth
              </Button>
              <Button loading={upgrading} onClick={() => upgrade('pro')}>
                Upgrade to Pro
              </Button>
            </InlineStack>
          </BlockStack>
        </Card>

        <Card>
          <BlockStack gap="200">
            <Text as="h2" variant="headingMd">Sync</Text>
            {syncMsg && <Text as="p" tone="success">{syncMsg}</Text>}
            <InlineStack>
              <Button onClick={syncNow} loading={syncing}>Sync POs now</Button>
            </InlineStack>
          </BlockStack>
        </Card>

        <Card>
          <BlockStack gap="200">
            <Text as="h2" variant="headingMd">Account</Text>
            <InlineStack>
              <Button url="/auth/logout" tone="critical" variant="plain">Sign out</Button>
            </InlineStack>
          </BlockStack>
        </Card>
      </BlockStack>
    </Page>
  );
}
