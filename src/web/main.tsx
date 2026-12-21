import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { AppLoadError } from './components/states/RouteErrorBoundary';
import { applyTheme, initialTheme } from './lib/theme';
import './styles.css';

applyTheme(initialTheme());

// A data router (one catch-all route; App declares the pages) so pages can use useBlocker, e.g. the
// submit form's "Leave without saving?" prompt.
// errorElement is the last resort: a friendly reload panel instead of the router's developer error page.
const router = createBrowserRouter([{ path: '*', element: <App />, errorElement: <AppLoadError /> }]);

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
