import React, { useEffect, useState } from 'react';
import { Delete, Lock, UserCheck } from 'lucide-react';
import type { PublicUser, UserRole } from '@shared/types';
import { apiFetch, setCsrfToken } from '../api/client';

interface StaffOption {
  id: number;
  name: string;
  role: UserRole;
}

interface LoginPageProps {
  shopName: string;
  onLogin: (user: PublicUser) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ shopName, onLogin }) => {
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch<{ staff: StaffOption[] }>('/api/auth/staff')
      .then((res) => {
        if (!active) return;
        setStaff(res.staff);
        if (res.staff.length > 0) setSelectedId(res.staff[0].id);
      })
      .catch(() => {
        if (active) setError('Unable to reach shop server.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const submitLogin = async (pinToSend: string) => {
    if (!selectedId || pinToSend.length < 4 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ user: PublicUser; csrfToken: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ userId: selectedId, pin: pinToSend }),
      });
      setCsrfToken(res.csrfToken);
      onLogin(res.user);
    } catch (err) {
      setPin('');
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        setPin((prev) => (prev.length < 6 ? prev + e.key : prev));
      } else if (e.key === 'Backspace') {
        setPin((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter') {
        void submitLogin(pin);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const appendDigit = (d: string) => {
    setError(null);
    setPin((prev) => (prev.length < 6 ? prev + d : prev));
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-[#0B0F17]">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#131A26]">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">{shopName}</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select staff member and enter PIN
            </p>
          </div>
          <Lock className="h-5 w-5 text-emerald-500" />
        </div>

        {/* Staff selector */}
        <div className="mt-5">
          {loading ? (
            <div className="h-14 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-800" />
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {staff.map((member) => {
                const active = member.id === selectedId;
                return (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(member.id);
                      setPin('');
                      setError(null);
                    }}
                    className={`flex min-h-[48px] items-center gap-2 rounded-xl border px-3 py-2 text-left transition ${
                      active
                        ? 'border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <UserCheck className="h-4 w-4 shrink-0" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{member.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {member.role === 'ADMIN' ? 'Owner / Admin' : 'Salesperson'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* PIN display dots */}
        <div className="mt-5 flex h-12 items-center justify-center gap-3 rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
          {Array.from({ length: 6 }).map((_, idx) => (
            <span
              key={idx}
              className={`h-3 w-3 rounded-full transition ${
                idx < pin.length ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            />
          ))}
        </div>

        {error && (
          <p className="mt-3 text-center text-xs font-medium text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        {/* Touch keypad */}
        <div className="mt-4 grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => appendDigit(digit)}
              className="min-h-[54px] rounded-xl border border-slate-200 bg-slate-50 text-lg font-semibold text-slate-900 transition active:scale-[0.97] hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPin('')}
            className="min-h-[54px] rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() => appendDigit('0')}
            className="min-h-[54px] rounded-xl border border-slate-200 bg-slate-50 text-lg font-semibold text-slate-900 transition active:scale-[0.97] hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800"
          >
            0
          </button>
          <button
            type="button"
            onClick={() => setPin((p) => p.slice(0, -1))}
            aria-label="Backspace"
            className="flex min-h-[54px] items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Delete className="h-5 w-5" />
          </button>
        </div>

        <button
          type="button"
          disabled={!selectedId || pin.length < 4 || submitting}
          onClick={() => void submitLogin(pin)}
          className="mt-4 min-h-[48px] w-full rounded-xl bg-emerald-500 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          {submitting ? 'Unlocking…' : 'Unlock Register'}
        </button>
      </div>
    </div>
  );
};
