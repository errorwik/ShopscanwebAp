import React, { useCallback, useEffect, useState } from 'react';
import {
  ArchiveRestore,
  Download,
  History,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  Shield,
  Store,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type {
  AuthSessionStatus,
  Category,
  OfflineQueuedSale,
  PublicUser,
  ShopSettings,
  Supplier,
  ThemeMode,
  UserRole,
} from '@shared/types';
import { apiFetch, apiUpload } from '../api/client';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { getQueuedSales, syncQueuedSales } from '../offline/queueDb';
import { useTheme } from '../theme/ThemeProvider';
import { resizeImageFile } from '../util/imageResize';

interface MoreSettingsPageProps {
  session: AuthSessionStatus;
  onRefreshSession: () => Promise<void>;
  onLogout: () => Promise<void>;
  onOfflineQueueChange: () => void;
}

export const MoreSettingsPage: React.FC<MoreSettingsPageProps> = ({
  session,
  onRefreshSession,
  onLogout,
  onOfflineQueueChange,
}) => {
  const isAdmin = session.user?.role === 'ADMIN';
  const { theme, setTheme } = useTheme();

  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [backups, setBackups] = useState<
    Array<{ filename: string; sizeBytes: number; createdAt: string }>
  >([]);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [queuedSales, setQueuedSales] = useState<OfflineQueuedSale[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Staff add form
  const [newUserName, setNewUserName] = useState('');
  const [newUserPin, setNewUserPin] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('SALESPERSON');
  const [resetTarget, setResetTarget] = useState<PublicUser | null>(null);
  const [resetPinVal, setResetPinVal] = useState('');

  // Supplier / Category add
  const [newCategory, setNewCategory] = useState('');
  const [newSupplierName, setNewSupplierName] = useState('');
  const [newSupplierPhone, setNewSupplierPhone] = useState('');

  // Restore confirm
  const [pendingRestoreFile, setPendingRestoreFile] = useState<File | null>(null);

  const loadAdminData = useCallback(async () => {
    const q = await getQueuedSales();
    setQueuedSales(q);
    if (!isAdmin) return;

    const [setRes, userRes, catRes, supRes, bkpRes] = await Promise.all([
      apiFetch<{ settings: ShopSettings }>('/api/admin/settings'),
      apiFetch<{ users: PublicUser[] }>('/api/users'),
      apiFetch<{ categories: Category[] }>('/api/meta/categories'),
      apiFetch<{ suppliers: Supplier[] }>('/api/meta/suppliers'),
      apiFetch<{
        lastBackupAt: string | null;
        backups: Array<{ filename: string; sizeBytes: number; createdAt: string }>;
      }>('/api/admin/backups'),
    ]);

    setSettings(setRes.settings);
    setUsers(userRes.users);
    setCategories(catRes.categories);
    setSuppliers(supRes.suppliers);
    setBackups(bkpRes.backups);
    setLastBackupAt(bkpRes.lastBackupAt);
  }, [isAdmin]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    await apiFetch('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(settings),
    });
    setTheme(settings.theme);
    await onRefreshSession();
    setStatusMsg('Shop settings saved.');
  };

  const handleLogoUpload = async (file: File) => {
    const resized = await resizeImageFile(file, 512, 0.85);
    const fd = new FormData();
    fd.append('image', resized);
    const res = await apiUpload<{ path: string }>('/api/products/upload-image', fd);
    if (settings) {
      const next = { ...settings, logo_path: res.path };
      setSettings(next);
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ logo_path: res.path }),
      });
      await onRefreshSession();
      setStatusMsg('Shop logo uploaded.');
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/users', {
      method: 'POST',
      body: JSON.stringify({ name: newUserName, pin: newUserPin, role: newUserRole }),
    });
    setNewUserName('');
    setNewUserPin('');
    setStatusMsg('Staff account created.');
    await loadAdminData();
  };

  const handleToggleUser = async (u: PublicUser) => {
    await apiFetch(`/api/users/${u.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: !u.is_active }),
    });
    await loadAdminData();
  };

  const handleResetPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    await apiFetch(`/api/users/${resetTarget.id}/reset-pin`, {
      method: 'POST',
      body: JSON.stringify({ pin: resetPinVal }),
    });
    setResetTarget(null);
    setResetPinVal('');
    setStatusMsg(`PIN updated for ${resetTarget.name}.`);
  };

  const handleRunBackup = async () => {
    const res = await apiFetch<{ filename: string }>('/api/admin/backups/run', { method: 'POST' });
    setStatusMsg(`Saved backup ${res.filename} to server backups folder.`);
    await loadAdminData();
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestoreFile) return;
    const fd = new FormData();
    fd.append('backup', pendingRestoreFile);
    setPendingRestoreFile(null);
    try {
      await apiUpload('/api/admin/backups/restore', fd);
      setStatusMsg('Backup restored and verified successfully. Reloading session…');
      await onRefreshSession();
      await loadAdminData();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Restore failed');
    }
  };

  const handleSyncOfflineQueue = async () => {
    const res = await syncQueuedSales();
    onOfflineQueueChange();
    await loadAdminData();
    setStatusMsg(`Synced ${res.syncedCount} offline sales (${res.failedCount} pending).`);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-3 pb-28 pt-4 sm:px-6 lg:pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            {isAdmin ? 'Settings, Staff & Backups' : 'Account & Device'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Signed in as {session.user?.name} ({session.user?.role})
          </p>
        </div>

        <div className="flex items-center gap-2">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => void onLogout()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <LogOut className="h-4 w-4" />
            Lock / Switch Staff
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Quick Links & Offline Queue */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <History className="h-4 w-4 text-emerald-500" />
              Sales History
            </div>
            <Link
              to="/history"
              className="rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-medium dark:bg-slate-800"
            >
              Open History
            </Link>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Reprint past receipts, filter by cashier or payment method, or void sales.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">Offline Sales Queue</span>
            <button
              type="button"
              onClick={() => void handleSyncOfflineQueue()}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-300 px-2.5 text-xs dark:border-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync ({queuedSales.length})
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {queuedSales.length === 0
              ? 'All offline sales are synced to the server.'
              : `${queuedSales.length} sale(s) queued in IndexedDB awaiting Wi-Fi.`}
          </p>
        </div>
      </div>

      {/* Appearance for any staff */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">Display Theme</span>
          <div className="flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
            {(['dark', 'light', 'system'] as ThemeMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setTheme(m)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                  theme === m
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isAdmin && settings && (
        <>
          {/* Shop & POS Settings */}
          <form
            onSubmit={(e) => void handleSaveSettings(e)}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26]"
          >
            <div className="flex items-center gap-2 text-base font-bold">
              <Store className="h-5 w-5 text-emerald-500" />
              Shop & POS Preferences
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-slate-500">Shop Name</label>
                <input
                  type="text"
                  value={settings.shop_name}
                  onChange={(e) => setSettings({ ...settings, shop_name: e.target.value })}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500">Phone</label>
                <input
                  type="text"
                  value={settings.shop_phone}
                  onChange={(e) => setSettings({ ...settings, shop_phone: e.target.value })}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm dark:border-slate-700"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-500">Address</label>
                <input
                  type="text"
                  value={settings.shop_address}
                  onChange={(e) => setSettings({ ...settings, shop_address: e.target.value })}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm dark:border-slate-700"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-500">Receipt Footer</label>
                <input
                  type="text"
                  value={settings.receipt_footer}
                  onChange={(e) => setSettings({ ...settings, receipt_footer: e.target.value })}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm dark:border-slate-700"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-500">Currency Symbol</label>
                <input
                  type="text"
                  maxLength={6}
                  value={settings.currency_symbol}
                  onChange={(e) => setSettings({ ...settings, currency_symbol: e.target.value })}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500">Currency Decimals</label>
                <select
                  value={settings.currency_decimals}
                  onChange={(e) =>
                    setSettings({ ...settings, currency_decimals: Number(e.target.value) })
                  }
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value={2}>2 decimals</option>
                  <option value={0}>0 decimals</option>
                  <option value={3}>3 decimals</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-500">Tax Rate (%)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="50"
                  value={(settings.tax_rate_bps / 100).toFixed(2)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      tax_rate_bps: Math.round(Number(e.target.value || '0') * 100),
                    })
                  }
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500">Inactivity Lock (minutes)</label>
                <input
                  type="number"
                  min="1"
                  max="240"
                  value={settings.inactivity_lock_minutes}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      inactivity_lock_minutes: Number(e.target.value || '5'),
                    })
                  }
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm dark:border-slate-700"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-500">Max Salesperson Discount (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={settings.max_salesperson_discount_pct}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      max_salesperson_discount_pct: Number(e.target.value || '0'),
                    })
                  }
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500">Shop Logo</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleLogoUpload(f);
                  }}
                  className="mt-1 block w-full text-xs text-slate-500 file:mr-2 file:min-h-[40px] file:rounded-xl file:border-0 file:bg-slate-200 file:px-3 dark:file:bg-slate-800"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-500">
                  USB / SD Backup Mirror Path (optional)
                </label>
                <input
                  type="text"
                  value={settings.backup_mirror_dir}
                  onChange={(e) => setSettings({ ...settings, backup_mirror_dir: e.target.value })}
                  placeholder="/mnt/sdcard/shopscan-backups"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono text-xs dark:border-slate-700"
                />
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ['tax_enabled', 'Enable Sales Tax'],
                  ['allow_negative_stock', 'Allow Selling Below Zero Stock'],
                  ['beep_enabled', 'Scanner Beep Sound'],
                  ['vibrate_enabled', 'Scanner Haptic Vibration'],
                ] as const
              ).map(([field, label]) => (
                <label
                  key={field}
                  className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-slate-200 px-3 text-xs dark:border-slate-800"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(settings[field])}
                    onChange={(e) => setSettings({ ...settings, [field]: e.target.checked })}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
              ))}
            </div>

            <button
              type="submit"
              className="min-h-[46px] rounded-xl bg-emerald-500 px-6 text-xs font-bold text-slate-950"
            >
              Save Settings
            </button>
          </form>

          {/* Staff Management */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26]">
            <div className="flex items-center gap-2 text-base font-bold">
              <Shield className="h-5 w-5 text-emerald-500" />
              Staff Accounts
            </div>

            <form
              onSubmit={(e) => void handleAddUser(e)}
              className="mt-3 grid gap-2 sm:grid-cols-4"
            >
              <input
                type="text"
                required
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                placeholder="Staff name"
                className="min-h-[44px] rounded-xl border border-slate-300 bg-transparent px-3 text-xs dark:border-slate-700"
              />
              <input
                type="password"
                required
                maxLength={6}
                pattern="\d{4,6}"
                value={newUserPin}
                onChange={(e) => setNewUserPin(e.target.value.replace(/\D/g, ''))}
                placeholder="4–6 digit PIN"
                className="min-h-[44px] rounded-xl border border-slate-300 bg-transparent px-3 font-mono text-xs dark:border-slate-700"
              />
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="SALESPERSON">Salesperson</option>
                <option value="ADMIN">Admin</option>
              </select>
              <button
                type="submit"
                className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950"
              >
                <UserPlus className="h-4 w-4" />
                Add Staff
              </button>
            </form>

            <div className="mt-4 divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {users.map((u) => (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                >
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">{u.name}</span>
                    <span className="ml-2 text-slate-500">
                      {u.role} · {u.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setResetTarget(u);
                        setResetPinVal('');
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 dark:border-slate-700"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Reset PIN
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleUser(u)}
                      className="min-h-[36px] rounded-lg border border-slate-300 px-2.5 dark:border-slate-700"
                    >
                      {u.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Categories & Suppliers */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
              <h3 className="text-sm font-bold">Categories</h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiFetch('/api/meta/categories', {
                    method: 'POST',
                    body: JSON.stringify({ name: newCategory }),
                  });
                  setNewCategory('');
                  await loadAdminData();
                }}
                className="mt-2 flex gap-2"
              >
                <input
                  type="text"
                  required
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="New category name"
                  className="min-h-[40px] flex-1 rounded-xl border border-slate-300 bg-transparent px-3 text-xs dark:border-slate-700"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[40px] items-center rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </form>
              <div className="mt-3 space-y-1 text-xs">
                {categories.map((c) => (
                  <div key={c.id} className="flex items-center justify-between py-1">
                    <span>{c.name}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/meta/categories/${c.id}`, { method: 'DELETE' });
                        await loadAdminData();
                      }}
                      className="text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
              <h3 className="text-sm font-bold">Suppliers</h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiFetch('/api/meta/suppliers', {
                    method: 'POST',
                    body: JSON.stringify({ name: newSupplierName, phone: newSupplierPhone }),
                  });
                  setNewSupplierName('');
                  setNewSupplierPhone('');
                  await loadAdminData();
                }}
                className="mt-2 grid grid-cols-3 gap-1.5"
              >
                <input
                  type="text"
                  required
                  value={newSupplierName}
                  onChange={(e) => setNewSupplierName(e.target.value)}
                  placeholder="Supplier"
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-transparent px-2 text-xs dark:border-slate-700"
                />
                <input
                  type="text"
                  value={newSupplierPhone}
                  onChange={(e) => setNewSupplierPhone(e.target.value)}
                  placeholder="Phone"
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-transparent px-2 text-xs dark:border-slate-700"
                />
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950"
                >
                  Add
                </button>
              </form>
              <div className="mt-3 space-y-1 text-xs">
                {suppliers.map((s) => (
                  <div key={s.id} className="flex items-center justify-between py-1">
                    <span>
                      {s.name} {s.phone ? `· ${s.phone}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/meta/suppliers/${s.id}`, { method: 'DELETE' });
                        await loadAdminData();
                      }}
                      className="text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Backup & Restore */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26]">
            <div className="flex items-center gap-2 text-base font-bold">
              <ArchiveRestore className="h-5 w-5 text-emerald-500" />
              Backup & Restore
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Last backup: {lastBackupAt ? new Date(lastBackupAt).toLocaleString() : 'Never'} ·
              Server keeps the latest 7 daily backups in{' '}
              <code className="font-mono">DATA_DIR/backups</code>. Homedroid&apos;s backup of{' '}
              <code className="font-mono">DATA_DIR</code> serves as your second line of defense.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href="/api/admin/backups/download"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950"
              >
                <Download className="h-4 w-4" />
                Download Backup (.zip)
              </a>
              <button
                type="button"
                onClick={() => void handleRunBackup()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-4 text-xs font-medium dark:border-slate-700"
              >
                Save Snapshot on Server
              </button>
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-amber-500/40 px-4 text-xs font-medium text-amber-600 dark:text-amber-300">
                Restore from .zip
                <input
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setPendingRestoreFile(f);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {backups.length > 0 && (
              <div className="mt-4 divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {backups.map((b) => (
                  <div key={b.filename} className="flex justify-between py-1.5">
                    <span className="font-mono">{b.filename}</span>
                    <span className="font-mono-num text-slate-500">
                      {(b.sizeBytes / 1024).toFixed(1)} KB
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* Reset PIN Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xs rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26]">
            <h3 className="text-sm font-bold">Reset PIN for {resetTarget.name}</h3>
            <form onSubmit={(e) => void handleResetPin(e)} className="mt-3 space-y-3">
              <input
                type="password"
                required
                pattern="\d{4,6}"
                maxLength={6}
                value={resetPinVal}
                onChange={(e) => setResetPinVal(e.target.value.replace(/\D/g, ''))}
                placeholder="New 4–6 digit PIN"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono text-sm dark:border-slate-700"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950"
                >
                  Save PIN
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingRestoreFile)}
        title="Restore Database Backup"
        description={`Restore from "${pendingRestoreFile?.name}"? ShopScan validates the SHA-256 checksum, schema version, and SQLite integrity before swapping atomically.`}
        confirmLabel="Validate & Restore"
        destructive
        onConfirm={() => void handleConfirmRestore()}
        onCancel={() => setPendingRestoreFile(null)}
      />
    </div>
  );
};
