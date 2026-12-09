import { createRoot } from 'react-dom/client';

import App from './App';
import { installStandaloneAdminApi } from '@/lib/standalone-api';
import { ErrorBoundary } from '@/components/error-boundary';

import './index.css';

// Static hosting (GitHub Pages): answer /api/admin/* in the browser.
if (import.meta.env.VITE_ADMIN_STANDALONE === 'true'
  && import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) {
  installStandaloneAdminApi({
    supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
    publishableKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  });
}

createRoot(document.getElementById('root')!, {
  // Keeps caught errors off reportError(), which would raise the dev overlay.
  onCaughtError: (error, errorInfo) => {
    console.error(error, errorInfo.componentStack);
  },
}).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
