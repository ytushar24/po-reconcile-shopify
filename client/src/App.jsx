import { useCallback, useState } from 'react';
import { Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import { Frame, Navigation } from '@shopify/polaris';
import {
  HomeIcon,
  OrderIcon,
  ReceiptIcon,
  SettingsIcon,
} from '@shopify/polaris-icons';

import Dashboard from './pages/Dashboard.jsx';
import PurchaseOrders from './pages/PurchaseOrders.jsx';
import InvoiceDetail from './pages/InvoiceDetail.jsx';
import Reconciliation from './pages/Reconciliation.jsx';
import Settings from './pages/Settings.jsx';

export default function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileNavActive, setMobileNavActive] = useState(false);

  const toggleMobileNav = useCallback(() => setMobileNavActive((a) => !a), []);

  // Preserve embedded query params (host/shop) across client-side navigation.
  const go = useCallback(
    (path) => () => navigate({ pathname: path, search: location.search }),
    [navigate, location.search]
  );

  const navMarkup = (
    <Navigation location={location.pathname}>
      <Navigation.Section
        items={[
          { label: 'Dashboard', icon: HomeIcon, onClick: go('/'), selected: location.pathname === '/' },
          {
            label: 'Purchase Orders',
            icon: OrderIcon,
            onClick: go('/purchase-orders'),
            selected: location.pathname.startsWith('/purchase-orders'),
          },
          {
            label: 'Reconciliations',
            icon: ReceiptIcon,
            onClick: go('/reconciliation'),
            selected: location.pathname.startsWith('/reconciliation'),
          },
          {
            label: 'Settings',
            icon: SettingsIcon,
            onClick: go('/settings'),
            selected: location.pathname.startsWith('/settings'),
          },
        ]}
      />
    </Navigation>
  );

  return (
    <Frame
      navigation={navMarkup}
      showMobileNavigation={mobileNavActive}
      onNavigationDismiss={toggleMobileNav}
    >
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/purchase-orders" element={<PurchaseOrders />} />
        <Route path="/invoices/:id" element={<InvoiceDetail />} />
        <Route path="/reconciliation" element={<Reconciliation />} />
        <Route path="/reconciliation/:id" element={<Reconciliation />} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
    </Frame>
  );
}
