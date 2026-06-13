import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AppProvider } from '@shopify/polaris';
import { Provider as AppBridgeProvider } from '@shopify/app-bridge-react';
import enTranslations from '@shopify/polaris/locales/en.json';
import '@shopify/polaris/build/esm/styles.css';

import App from './App.jsx';
import SessionTokenProvider from './components/SessionTokenProvider.jsx';

const host = new URLSearchParams(window.location.search).get('host');
const apiKey = import.meta.env.VITE_SHOPIFY_API_KEY;

// App Bridge is mandatory when embedded in Shopify admin (host present). In local
// standalone dev there is no host, so we render Polaris-only to keep the UI usable.
function Root() {
  const tree = (
    <BrowserRouter>
      <App />
    </BrowserRouter>
  );

  if (host && apiKey) {
    return (
      <AppBridgeProvider config={{ apiKey, host, forceRedirect: true }}>
        <SessionTokenProvider>
          {tree}
        </SessionTokenProvider>
      </AppBridgeProvider>
    );
  }
  return tree;
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppProvider i18n={enTranslations}>
      <Root />
    </AppProvider>
  </React.StrictMode>
);
