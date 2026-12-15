import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  Boxes,
  History,
  Lock,
  MoreHorizontal,
  Package,
  ScanBarcode,
  Search,
  WifiOff,
} from 'lucide-react';
import type { AuthSessionStatus } from '@shared/types';
import { useOnlineStatus } from '../offline/usePWAInstall';
import { PWAInstallButton } from './PWAInstallButton';

interface AppShellProps {
  session: AuthSessionStatus;
  queuedCount: number;
  onLock: () => Promise<void>;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ session, queuedCount, onLock, children }) => {
  const isOnline = useOnlineStatus();
  const isAdmin = session.user?.role === 'ADMIN';
  const shopName = session.settings?.shop_name || 'ShopScan POS';

  const adminNav = [
    { to: '/sell', label: 'Sell', icon: ScanBarcode },
    { to: '/products', label: 'Products', icon: Package },
    { to: '/stock', label: 'Stock', icon: Boxes },
    { to: '/reports', label: 'Reports', icon: BarChart3 },
    { to: '/more', label: 'More', icon: MoreHorizontal },
  ];

  const salesNav = [
    { to: '/sell', label: 'Sell', icon: ScanBarcode },
    { to: '/history', label: 'History', icon: History },
    { to: '/lookup', label: 'Lookup', icon: Search },
  ];

  const navItems = isAdmin ? adminNav : salesNav;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0B0F17] dark:text-slate-100 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col lg:border-r lg:border-slate-200 lg:bg-white dark:lg:border-slate-800 dark:lg:bg-[#131A26]">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5 dark:border-slate-800">
          {session.settings?.logo_path ? (
            <img
              src={session.settings.logo_path}
              alt={shopName}
              referrerPolicy="no-referrer"
              className="h-8 w-8 rounded-lg object-cover"
            />
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 font-bold text-slate-950">
              S
            </div>
          )}
          <div className="min-w-0">
            <div className="truncate text-sm font-bold text-slate-900 dark:text-white">
              {shopName}
            </div>
            <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {session.user?.name}
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition ${
                    isActive
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="whitespace-nowrap">{item.label}</span>
              </NavLink>
            );
          })}
          {isAdmin && (
            <NavLink
              to="/history"
              className={({ isActive }) =>
                `flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                }`
              }
            >
              <History className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">History</span>
            </NavLink>
          )}
        </nav>

        <div className="space-y-2 border-t border-slate-200 p-3 dark:border-slate-800">
          {!isOnline && (
            <div className="flex items-center gap-2 rounded-xl bg-amber-500/15 px-3 py-2 text-xs text-amber-600 dark:text-amber-300">
              <WifiOff className="h-4 w-4 shrink-0" />
              <span>Offline · {queuedCount} queued</span>
            </div>
          )}
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => void onLock()}
            className="flex min-h-[42px] w-full items-center gap-2 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Lock className="h-4 w-4" />
            Lock Register
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Mobile Top Bar */}
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-slate-200 bg-white/95 px-3 backdrop-blur-md dark:border-slate-800 dark:bg-[#131A26]/95 lg:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-bold text-slate-900 dark:text-white">
              {shopName}
            </span>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-500">
                <WifiOff className="h-3 w-3" />
                Offline{queuedCount > 0 ? ` (${queuedCount})` : ''}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => void onLock()}
              aria-label="Lock register"
              className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Lock className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="flex-1">{children}</main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className={`fixed bottom-0 left-0 right-0 z-40 grid h-14 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe dark:border-slate-800 dark:bg-[#131A26]/95 lg:hidden ${
          isAdmin ? 'grid-cols-5' : 'grid-cols-3'
        }`}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
                  isActive
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`
              }
            >
              <Icon className="h-5 w-5" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
};
