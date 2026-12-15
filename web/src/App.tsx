import React, { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AuthSessionStatus, PublicUser } from '@shared/types';
import { apiFetch, setCsrfToken, setOnUnauthenticated } from './api/client';
import { AppShell } from './components/AppShell';
import { getQueuedSales, syncQueuedSales } from './offline/queueDb';
import { useOnlineStatus } from './offline/usePWAInstall';
import { HistoryPage } from './pages/HistoryPage';
import { LoginPage } from './pages/LoginPage';
import { MoreSettingsPage } from './pages/MoreSettingsPage';
import { ProductsPage } from './pages/ProductsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SellPage } from './pages/SellPage';
import { SetupWizardPage } from './pages/SetupWizardPage';
import { StockPage } from './pages/StockPage';
import { ThemeProvider, useTheme } from './theme/ThemeProvider';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const AppInner: React.FC = () => {
  const isOnline = useOnlineStatus();
  const { setTheme } = useTheme();
  const [session, setSession] = useState<AuthSessionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [queuedCount, setQueuedCount] = useState(0);

  const refreshQueueCount = useCallback(async () => {
    try {
      const q = await getQueuedSales();
      setQueuedCount(q.length);
    } catch {
      setQueuedCount(0);
    }
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const data = await apiFetch<AuthSessionStatus>('/api/auth/session');
      setSession(data);
      setCsrfToken(data.csrfToken);
      if (data.settings?.theme) {
        setTheme(data.settings.theme);
      }
    } catch {
      // If completely offline, keep current session state if already logged in
      setSession((prev) => prev ?? null);
    } finally {
      setLoading(false);
    }
  }, [setTheme]);

  useEffect(() => {
    void refreshSession();
    void refreshQueueCount();
  }, [refreshSession, refreshQueueCount]);

  useEffect(() => {
    setOnUnauthenticated(() => {
      setCsrfToken(null);
      setSession((prev) =>
        prev ? { ...prev, authenticated: false, user: null, csrfToken: null } : prev
      );
    });
    return () => setOnUnauthenticated(null);
  }, []);

  // Auto-sync offline sales queue whenever connectivity returns while authenticated
  useEffect(() => {
    if (!isOnline || !session?.authenticated) return;
    void syncQueuedSales().then(() => refreshQueueCount());
  }, [isOnline, session?.authenticated, refreshQueueCount]);

  const handleLogout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore offline logout errors
    }
    setCsrfToken(null);
    setSession((prev) =>
      prev ? { ...prev, authenticated: false, user: null, csrfToken: null } : prev
    );
  }, []);

  // Client-side inactivity auto-lock matching shop settings
  useEffect(() => {
    if (!session?.authenticated) return;
    const minutes = session.settings?.inactivity_lock_minutes ?? 5;
    let timer = window.setTimeout(() => void handleLogout(), minutes * 60_000);

    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void handleLogout(), minutes * 60_000);
    };

    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    for (const ev of events) {
      window.addEventListener(ev, reset, { passive: true });
    }
    return () => {
      window.clearTimeout(timer);
      for (const ev of events) {
        window.removeEventListener(ev, reset);
      }
    };
  }, [session?.authenticated, session?.settings?.inactivity_lock_minutes, handleLogout]);

  if (loading || !session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-[#0B0F17] dark:text-slate-400">
        Loading ShopScan POS…
      </div>
    );
  }

  if (session.needsSetup) {
    return (
      <SetupWizardPage
        onComplete={(_user: PublicUser) => {
          void refreshSession();
        }}
      />
    );
  }

  if (!session.authenticated || !session.user) {
    return (
      <LoginPage
        shopName={session.settings?.shop_name || 'ShopScan POS'}
        onLogin={() => {
          void refreshSession();
        }}
      />
    );
  }

  const isAdmin = session.user.role === 'ADMIN';

  return (
    <AppShell session={session} queuedCount={queuedCount} onLock={handleLogout}>
      <Routes>
        <Route
          path="/sell"
          element={
            <SellPage session={session} onOfflineQueueChange={() => void refreshQueueCount()} />
          }
        />
        <Route path="/history" element={<HistoryPage session={session} />} />
        <Route path="/lookup" element={<ProductsPage session={session} />} />

        {isAdmin && (
          <>
            <Route path="/products" element={<ProductsPage session={session} />} />
            <Route path="/stock" element={<StockPage session={session} />} />
            <Route path="/reports" element={<ReportsPage session={session} />} />
            <Route
              path="/more"
              element={
                <MoreSettingsPage
                  session={session}
                  onRefreshSession={refreshSession}
                  onLogout={handleLogout}
                  onOfflineQueueChange={() => void refreshQueueCount()}
                />
              }
            />
          </>
        )}

        <Route path="*" element={<Navigate to="/sell" replace />} />
      </Routes>
    </AppShell>
  );
};

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider initialTheme="dark">
        <BrowserRouter>
          <AppInner />
        </BrowserRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
