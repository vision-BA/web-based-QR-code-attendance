import { useEffect, useState } from 'react';
import { Database, Save } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { UserProfile } from '../types.ts';
import { LoadingPanel, formatDateTime, formatRoleLabel } from './ui.tsx';

// --- Audit Logs ---
export function AuditLogsView() {
  const [logs, setLogs] = useState<
    {
      id: number;
      actorEmail: string;
      actorRole: string;
      action: string;
      entityType: string;
      entityId: string;
      reason: string;
      previousValue: unknown;
      newValue: unknown;
      createdAt: string;
    }[]
  >([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const qs = search.trim() ? `?action=${encodeURIComponent(search.trim())}` : '';
    authFetch(`/api/audit-logs${qs}`)
      .then(async (r) => {
        const json = await r.json();
        if (active && r.ok) setLogs(json.logs ?? []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">Audit logs</h2>
          <p className="mt-1 text-sm text-[#475467]">
            Immutable trail of account updates, session closures, attendance corrections, and configuration changes.
          </p>
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by action (e.g., CORRECTED)"
          className="px-3.5 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white w-full sm:w-64"
        />
      </div>

      {loading ? (
        <LoadingPanel />
      ) : (
        <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                  <th className="px-5 py-3">Timestamp</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Entity</th>
                  <th className="px-5 py-3">Reason / Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {logs.map((l) => (
                  <tr key={l.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-3 font-mono text-xs tabular-nums text-[#667085] whitespace-nowrap">
                      {formatDateTime(l.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-xs font-mono text-[#0F172A]">{l.actorEmail}</div>
                      <div className="text-[11px] text-[#667085]">{formatRoleLabel(l.actorRole)}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-[#1E3A5F] whitespace-nowrap">
                      {l.action}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#475467] whitespace-nowrap">
                      {l.entityType} {l.entityId ? `#${l.entityId}` : ''}
                    </td>
                    <td className="px-5 py-3 text-xs text-[#475467] max-w-md">
                      {l.reason || (l.newValue ? JSON.stringify(l.newValue).slice(0, 120) : '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// --- System Settings & Database Backup ---
export function SettingsView({
  onToast,
  onSettingsUpdated,
}: {
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
  onSettingsUpdated: () => void;
}) {
  const [form, setForm] = useState({
    institutionName: '',
    defaultSessionDurationMinutes: 60,
    defaultLateThresholdMinutes: 15,
    defaultQrRefreshSeconds: 30,
    lowAttendanceThresholdPercent: 75,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    authFetch('/api/settings')
      .then(async (r) => {
        const json = await r.json();
        if (r.ok && json.settings) {
          setForm({
            institutionName: json.settings.institutionName,
            defaultSessionDurationMinutes: json.settings.defaultSessionDurationMinutes,
            defaultLateThresholdMinutes: json.settings.defaultLateThresholdMinutes,
            defaultQrRefreshSeconds: json.settings.defaultQrRefreshSeconds,
            lowAttendanceThresholdPercent: json.settings.lowAttendanceThresholdPercent,
          });
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok) {
        onToast('error', json.error ?? 'Failed to save settings.');
        return;
      }
      onToast('success', 'Institutional attendance settings updated.');
      onSettingsUpdated();
    } finally {
      setSaving(false);
    }
  };

  const downloadBackup = async () => {
    try {
      const res = await authFetch('/api/admin/backup');
      if (!res.ok) {
        onToast('error', 'Failed to export database backup.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `quorum-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast('success', 'Database snapshot downloaded.');
    } catch {
      onToast('error', 'Backup export failed.');
    }
  };

  if (loading) return <LoadingPanel />;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">System settings</h2>
        <p className="mt-1 text-sm text-[#475467]">
          Configure institutional attendance defaults, QR refresh intervals, and compliance thresholds.
        </p>
      </div>

      <form onSubmit={handleSave} className="bg-white border border-[#E4E7EC] rounded-lg p-6 space-y-5">
        <div>
          <label className="block text-xs font-medium text-[#344054] mb-1.5">Institution name</label>
          <input
            required
            value={form.institutionName}
            onChange={(e) => setForm({ ...form, institutionName: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-[#D0D5DD] rounded-md"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#344054] mb-1.5">Default session duration (minutes)</label>
            <input
              type="number"
              min={10}
              max={240}
              value={form.defaultSessionDurationMinutes}
              onChange={(e) => setForm({ ...form, defaultSessionDurationMinutes: Number(e.target.value) })}
              className="w-full px-3.5 py-2 text-sm font-mono border border-[#D0D5DD] rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#344054] mb-1.5">Late arrival threshold (minutes)</label>
            <input
              type="number"
              min={0}
              max={120}
              value={form.defaultLateThresholdMinutes}
              onChange={(e) => setForm({ ...form, defaultLateThresholdMinutes: Number(e.target.value) })}
              className="w-full px-3.5 py-2 text-sm font-mono border border-[#D0D5DD] rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#344054] mb-1.5">QR token rotation interval (seconds)</label>
            <input
              type="number"
              min={10}
              max={120}
              value={form.defaultQrRefreshSeconds}
              onChange={(e) => setForm({ ...form, defaultQrRefreshSeconds: Number(e.target.value) })}
              className="w-full px-3.5 py-2 text-sm font-mono border border-[#D0D5DD] rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#344054] mb-1.5">Minimum attendance threshold (%)</label>
            <input
              type="number"
              min={40}
              max={95}
              value={form.lowAttendanceThresholdPercent}
              onChange={(e) => setForm({ ...form, lowAttendanceThresholdPercent: Number(e.target.value) })}
              className="w-full px-3.5 py-2 text-sm font-mono border border-[#D0D5DD] rounded-md"
            />
          </div>
        </div>
        <div className="pt-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving…' : 'Save settings'}</span>
          </button>
        </div>
      </form>

      <div className="bg-white border border-[#E4E7EC] rounded-lg p-6">
        <h3 className="text-sm font-semibold text-[#0F172A]">Database backup export</h3>
        <p className="mt-1 text-xs text-[#667085] leading-relaxed">
          Generate a consistent JSON snapshot of departments, users, courses, enrollments, sessions, attendance records, and audit logs. Export is restricted to authenticated administrators and logged in the audit trail.
        </p>
        <button
          type="button"
          onClick={() => void downloadBackup()}
          className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#344054] bg-white border border-[#D0D5DD] hover:bg-slate-50 rounded-md cursor-pointer"
        >
          <Database className="w-4 h-4" />
          <span>Download backup snapshot</span>
        </button>
      </div>
    </div>
  );
}

// --- User Profile ---
export function ProfileView({
  user,
  departmentName,
  onToast,
  onUpdated,
}: {
  user: UserProfile;
  departmentName: string | null;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
  onUpdated: () => void;
}) {
  const [fullName, setFullName] = useState(user.fullName);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [saving, setSaving] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);

  useEffect(() => {
    setFullName(user.fullName);
    setPhone(user.phone ?? '');
  }, [user]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, phone }),
      });
      const json = await res.json();
      if (!res.ok) {
        onToast('error', json.error ?? 'Failed to update profile.');
        return;
      }
      onToast('success', 'Profile updated.');
      onUpdated();
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwSaving(true);
    try {
      const res = await authFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const json = await res.json();
      if (!res.ok) {
        onToast('error', json.error ?? 'Failed to update passphrase.');
        return;
      }
      onToast('success', 'Secondary account passphrase updated.');
      setCurrentPassword('');
      setNewPassword('');
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">Profile & account security</h2>
        <p className="mt-1 text-sm text-[#475467]">
          {formatRoleLabel(user.role)} · {departmentName || 'Institution-wide'} · <span className="font-mono">{user.email}</span>
        </p>
      </div>

      <form onSubmit={handleSaveProfile} className="bg-white border border-[#E4E7EC] rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-[#0F172A]">Personal details</h3>
        <div>
          <label className="block text-xs font-medium text-[#344054] mb-1.5">Full name</label>
          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full px-3.5 py-2 text-sm border border-[#D0D5DD] rounded-md" />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#344054] mb-1.5">Phone number</label>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full px-3.5 py-2 text-sm border border-[#D0D5DD] rounded-md" />
        </div>
        {(user.studentNumber || user.staffNumber) ? (
          <div className="text-xs text-[#667085] font-mono">
            University ID: {user.studentNumber || user.staffNumber}
          </div>
        ) : null}
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save profile'}
        </button>
      </form>

      <form onSubmit={handlePasswordChange} className="bg-white border border-[#E4E7EC] rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-[#0F172A]">Secondary passphrase</h3>
        <p className="text-xs text-[#667085]">
          Primary sign-in uses your Google account. You can also maintain an optional hashed secondary passphrase for institutional security checks.
        </p>
        <div>
          <label className="block text-xs font-medium text-[#344054] mb-1.5">Current passphrase (if already set)</label>
          <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full px-3.5 py-2 text-sm border border-[#D0D5DD] rounded-md" />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#344054] mb-1.5">New passphrase (min. 8 characters)</label>
          <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full px-3.5 py-2 text-sm border border-[#D0D5DD] rounded-md" />
        </div>
        <button
          type="submit"
          disabled={pwSaving || newPassword.length < 8}
          className="px-4 py-2 text-sm font-medium text-[#344054] bg-white border border-[#D0D5DD] hover:bg-slate-50 rounded-md cursor-pointer disabled:opacity-50"
        >
          {pwSaving ? 'Updating…' : 'Update passphrase'}
        </button>
      </form>
    </div>
  );
}
