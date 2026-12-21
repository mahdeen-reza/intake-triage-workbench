import { lazy, Suspense, type ReactNode } from 'react';
import { Route, Routes, useLocation } from 'react-router';
import { ApiError } from '@/lib/api';
import { useMe } from '@/hooks/useMe';
import { AppShell } from '@/components/layout/AppShell';
import { RequireAction } from '@/components/layout/RequireAction';
import { FullPageLoading, StatePanel } from '@/components/states/StatePanel';
import { RouteErrorBoundary } from '@/components/states/RouteErrorBoundary';
import { Button } from '@/components/ui/button';
import { IdeaBoardPage } from '@/routes/IdeaBoardPage';
import { NotFoundPage } from '@/routes/NotFoundPage';
import { SubmitPage } from '@/routes/submit/SubmitPage';
import { MyRequestsPage } from '@/routes/requests/MyRequestsPage';
import { IdeaPage } from '@/routes/ideas/IdeaPage';

// PM and admin screens load on first visit: most people only use the board and the form.
const AdminHomePage = lazy(() =>
  import('@/routes/admin/AdminHomePage').then((m) => ({ default: m.AdminHomePage })),
);
const AuditPage = lazy(() => import('@/routes/admin/AuditPage').then((m) => ({ default: m.AuditPage })));
const PicklistsPage = lazy(() =>
  import('@/routes/admin/PicklistsPage').then((m) => ({ default: m.PicklistsPage })),
);
const AiSettingsPage = lazy(() =>
  import('@/routes/admin/AiSettingsPage').then((m) => ({ default: m.AiSettingsPage })),
);
const CyclesPage = lazy(() => import('@/routes/admin/CyclesPage').then((m) => ({ default: m.CyclesPage })));
const UsersPage = lazy(() => import('@/routes/admin/UsersPage').then((m) => ({ default: m.UsersPage })));
const DataImportPage = lazy(() =>
  import('@/routes/admin/DataImportPage').then((m) => ({ default: m.DataImportPage })),
);
const DashboardPage = lazy(() =>
  import('@/routes/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const TriageBoardPage = lazy(() =>
  import('@/routes/triage/TriageBoardPage').then((m) => ({ default: m.TriageBoardPage })),
);
const TriageRequestPage = lazy(() =>
  import('@/routes/triage/TriageRequestPage').then((m) => ({ default: m.TriageRequestPage })),
);

// After a redeploy an open tab may ask for page code that no longer exists: show a reload panel in the shell.
function Lazy({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <RouteErrorBoundary resetKey={pathname}>
      <Suspense fallback={<FullPageLoading />}>{children}</Suspense>
    </RouteErrorBoundary>
  );
}

export function App() {
  const { data: me, isPending, error } = useMe();

  if (isPending) return <FullPageLoading />;
  if (error || !me) {
    const status = error instanceof ApiError ? error.status : 0;
    return (
      <div className="flex h-full items-center justify-center p-6">
        <StatePanel
          tone="error"
          title={
            status === 401
              ? "You're not signed in"
              : status === 403
                ? "This account can't use IS Intake"
                : "IS Intake couldn't load"
          }
          action={
            <Button variant="secondary" onClick={() => window.location.reload()}>
              Reload
            </Button>
          }
        >
          {status === 401
            ? 'Reload the page to sign in with your company account.'
            : status === 403
              ? (error?.message ?? 'Sign in with your company account.')
              : 'The server did not respond. Reload the page; if it keeps happening, tell the IS team.'}
        </StatePanel>
      </div>
    );
  }

  return (
    <Routes>
      <Route element={<AppShell me={me} />}>
        <Route index element={<IdeaBoardPage />} />
        <Route
          path="submit/:ref?"
          element={
            <RequireAction me={me} action="request.submit">
              <SubmitPage />
            </RequireAction>
          }
        />
        <Route
          path="requests/mine"
          element={
            <RequireAction me={me} action="request.view_own">
              <MyRequestsPage />
            </RequireAction>
          }
        />
        <Route
          path="ideas/:ref"
          element={
            <RequireAction me={me} action="board.view">
              <IdeaPage />
            </RequireAction>
          }
        />
        <Route
          path="triage"
          element={
            <RequireAction me={me} action="triage.view">
              <Lazy>
                <TriageBoardPage />
              </Lazy>
            </RequireAction>
          }
        />
        <Route
          path="triage/:ref"
          element={
            <RequireAction me={me} action="triage.view">
              <Lazy>
                <TriageRequestPage />
              </Lazy>
            </RequireAction>
          }
        />
        <Route
          path="dashboard"
          element={
            <RequireAction me={me} action="dashboard.view">
              <Lazy>
                <DashboardPage />
              </Lazy>
            </RequireAction>
          }
        />
        <Route
          path="admin"
          element={
            <RequireAction me={me} action="admin.manage">
              <Lazy>
                <AdminHomePage />
              </Lazy>
            </RequireAction>
          }
        />
        <Route
          path="admin/users"
          element={
            <RequireAction me={me} action="admin.manage">
              <Lazy>
                <UsersPage />
              </Lazy>
            </RequireAction>
          }
        />
        <Route
          path="admin/ai"
          element={
            <RequireAction me={me} action="admin.manage">
              <Lazy>
                <AiSettingsPage />
              </Lazy>
            </RequireAction>
          }
        />
        <Route
          path="admin/cycles"
          element={
            <RequireAction me={me} action="admin.manage">
              <Lazy>
                <CyclesPage />
              </Lazy>
            </RequireAction>
          }
        />
        <Route
          path="admin/picklists"
          element={
            <RequireAction me={me} action="admin.manage">
              <Lazy>
                <PicklistsPage />
              </Lazy>
            </RequireAction>
          }
        />
        <Route
          path="admin/audit"
          element={
            <RequireAction me={me} action="admin.manage">
              <Lazy>
                <AuditPage />
              </Lazy>
            </RequireAction>
          }
        />
        <Route
          path="admin/import"
          element={
            <RequireAction me={me} action="admin.manage">
              <Lazy>
                <DataImportPage />
              </Lazy>
            </RequireAction>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
