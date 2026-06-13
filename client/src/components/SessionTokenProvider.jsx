import { useEffect } from 'react';
import { useAppBridge } from '@shopify/app-bridge-react';
import { getSessionToken } from '@shopify/app-bridge/utilities';
import { setSessionTokenGetter } from '../api.js';

// Connects the App Bridge session token to our centralized API client so every
// fetch carries a valid Authorization: Bearer header.
export default function SessionTokenProvider({ children }) {
  const app = useAppBridge();

  useEffect(() => {
    setSessionTokenGetter(() => getSessionToken(app));
  }, [app]);

  return children;
}
