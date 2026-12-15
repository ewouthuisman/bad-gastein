import { Suspense, useState, type ReactElement } from 'react';
import { HashRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { TabBar } from './tabs/TabBar';
import { AuthProvider, useAuth } from './auth/AuthProvider';
import { LoginPage } from './auth/LoginPage';
import { RegisterPage } from './auth/RegisterPage';
import { ProfileSheet } from './auth/ProfileSheet';
import { LocationProvider } from './features/location/LocationProvider';
import { initials } from './features/map/layers';
import { InstallBanner, shouldShowInstallBanner } from './features/push/InstallBanner';
import { PermissionsOnboarding, PushKeepAlive } from './features/onboarding/PermissionsOnboarding';
import { BarDwellTracker } from './features/soipen/BarDwellTracker';
import { Overlay } from './lib/Overlay';
import { OutboxNotices } from './lib/OutboxNotices';
import { ErrorBoundary } from './lib/ErrorBoundary';
import { lazyNamed } from './lib/lazyWithReload';

// Every tab is its own chunk (the map one with maplibre in it), so the first start only loads what it shows.
// The service worker precaches them all, so switching tabs works offline too.
const KaartTab = lazyNamed(() => import('./tabs/KaartTab'), 'KaartTab');
const BergTab = lazyNamed(() => import('./tabs/BergTab'), 'BergTab');
const AiTab = lazyNamed(() => import('./tabs/AiTab'), 'AiTab');
const Crazy88Tab = lazyNamed(() => import('./tabs/Crazy88Tab'), 'Crazy88Tab');
const PlanningTab = lazyNamed(() => import('./tabs/PlanningTab'), 'PlanningTab');
const AdminPage = lazyNamed(() => import('./features/admin/AdminPage'), 'AdminPage');

/** Every tab gets its own ErrorBoundary: a crash in one leaves the others working. */
const guarded = (name: string, el: ReactElement) => (
  <ErrorBoundary name={name}>
    <Suspense
      fallback={
        <div className="page muted" aria-busy="true">
          Laden…
        </div>
      }
    >
      {el}
    </Suspense>
  </ErrorBoundary>
);

function SignedInShell() {
  const { session, profile, loading } = useAuth();
  const [showProfile, setShowProfile] = useState(false);
  const [installOpen, setInstallOpen] = useState(shouldShowInstallBanner);
  const { pathname } = useLocation();
  if (loading) return <div className="page muted">Laden…</div>;
  if (!session) return <Navigate to="/login" replace />;
  return (
    <LocationProvider>
      <div className="shell">
        {/* A fresh <main> per tab: the new tab fades in and starts at the top, not at the last tab's scroll. */}
        <main className="content tab-view" key={pathname}>
          <Outlet />
        </main>
        <TabBar />
        <button
          type="button"
          className="profile-btn"
          aria-label="Profiel"
          style={{ background: profile?.color ?? '#fff' }}
          onClick={() => setShowProfile(true)}
        >
          {initials(profile?.display_name ?? '?')}
        </button>
        {/* Helpers around the tabs: if one crashes it disappears quietly instead of taking the tabs with it. */}
        <ErrorBoundary name="onboarding" silent>
          {installOpen ? <InstallBanner onClose={() => setInstallOpen(false)} /> : <PermissionsOnboarding />}
        </ErrorBoundary>
        <ErrorBoundary name="push-keepalive" silent>
          <PushKeepAlive />
        </ErrorBoundary>
        <ErrorBoundary name="bar-dwell" silent>
          <BarDwellTracker />
        </ErrorBoundary>
        <ErrorBoundary name="outbox" silent>
          <OutboxNotices />
        </ErrorBoundary>
        {showProfile && (
          <Overlay onClose={() => setShowProfile(false)}>
            <ErrorBoundary name="profiel">
              <ProfileSheet onClose={() => setShowProfile(false)} />
            </ErrorBoundary>
          </Overlay>
        )}
      </div>
    </LocationProvider>
  );
}

function PublicShell() {
  return (
    <div className="shell">
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<PublicShell />}>
        <Route path="/login" element={guarded('login', <LoginPage />)} />
        <Route path="/registreer" element={guarded('registreer', <RegisterPage />)} />
      </Route>
      <Route element={<SignedInShell />}>
        <Route path="/" element={<Navigate to="/kaart" replace />} />
        <Route path="/kaart" element={guarded('kaart', <KaartTab />)} />
        <Route path="/berg" element={guarded('berg', <BergTab />)} />
        <Route path="/ai" element={guarded('ai', <AiTab />)} />
        <Route path="/crazy88" element={guarded('crazy88', <Crazy88Tab />)} />
        {/* The house moved under Soipie; old links and notifications still land somewhere sensible. */}
        <Route path="/huis" element={<Navigate to="/ai" replace />} />
        <Route path="/planning" element={guarded('planning', <PlanningTab />)} />
        <Route path="/admin" element={guarded('admin', <AdminPage />)} />
        <Route path="*" element={<Navigate to="/kaart" replace />} />
      </Route>
    </Routes>
  );
}

/** Set by the Preview workflow: a pull request build, maybe on the live database. Never set in production. */
const PREVIEW: string | undefined = import.meta.env.VITE_PREVIEW;

export function App() {
  return (
    <AuthProvider>
      {PREVIEW && (
        <div className={`preview-banner${PREVIEW.includes('LIVE') ? ' live' : ''}`} role="status">
          Preview · {PREVIEW}
        </div>
      )}
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    </AuthProvider>
  );
}
