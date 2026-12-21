import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastMessage } from '../types.ts';

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRoleLabel(role: string): string {
  switch (role) {
    case 'ADMIN':
      return 'Administrator';
    case 'LECTURER':
      return 'Lecturer';
    case 'STUDENT':
      return 'Student';
    case 'HOD':
      return 'Head of Department';
    default:
      return role;
  }
}

export function StatusText({ status }: { status: string }) {
  const normalized = status.toUpperCase();
  let colorClass = 'text-slate-600';
  let label = status;
  if (normalized === 'PRESENT' || normalized === 'ACTIVE' || normalized === 'ENROLLED' || normalized === 'SATISFACTORY') {
    colorClass = 'text-[#15803D]';
    label = normalized === 'PRESENT' ? 'Present' : normalized === 'ACTIVE' ? 'Active' : normalized === 'ENROLLED' ? 'Enrolled' : 'Satisfactory';
  } else if (normalized === 'LATE' || normalized === 'DRAFT' || normalized === 'PENDING') {
    colorClass = 'text-[#B45309]';
    label = normalized === 'LATE' ? 'Late' : normalized === 'DRAFT' ? 'Draft' : 'Pending';
  } else if (normalized === 'ABSENT' || normalized === 'EXPIRED' || normalized === 'BELOW THRESHOLD' || normalized === 'INACTIVE') {
    colorClass = 'text-[#B91C1C]';
    label =
      normalized === 'ABSENT'
        ? 'Absent'
        : normalized === 'EXPIRED'
          ? 'Expired'
          : normalized === 'INACTIVE'
            ? 'Inactive'
            : 'Below Threshold';
  } else if (normalized === 'CLOSED') {
    colorClass = 'text-slate-600';
    label = 'Closed';
  }
  return <span className={`font-medium whitespace-nowrap ${colorClass}`}>{label}</span>;
}

export function StatBlock({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="bg-white border border-[#E4E7EC] rounded-lg px-5 py-4 min-w-0">
      <div className="text-xs font-medium text-[#667085] truncate">{label}</div>
      <div className="mt-1.5 text-2xl font-semibold text-[#0F172A] font-mono tabular-nums tracking-tight">
        {value}
      </div>
      {hint ? <div className="mt-1 text-xs text-[#667085] truncate">{hint}</div> : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-[#E4E7EC] rounded-lg px-6 py-12 text-center">
      <h3 className="text-sm font-semibold text-[#0F172A]">{title}</h3>
      <p className="mt-1.5 text-sm text-[#667085] max-w-md mx-auto">{description}</p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function LoadingPanel({ label = 'Loading records…' }: { label?: string }) {
  return (
    <div className="space-y-4" aria-label={label}>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-24 rounded-lg bg-slate-200/60 animate-pulse" />
        ))}
      </div>
      <div className="h-72 rounded-lg bg-slate-200/60 animate-pulse" />
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  destructive = false,
  onConfirm,
  onCancel,
  loading = false,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="bg-white border border-[#E4E7EC] rounded-lg max-w-md w-full p-6 shadow-xl">
        <h3 className="text-base font-semibold text-[#0F172A]">{title}</h3>
        <p className="mt-2 text-sm text-[#475467] leading-relaxed">{message}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="px-4 py-2 text-sm font-medium text-[#344054] bg-white border border-[#D0D5DD] rounded-md hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`px-4 py-2 text-sm font-medium text-white rounded-md transition-colors cursor-pointer disabled:opacity-60 ${
              destructive ? 'bg-[#B91C1C] hover:bg-[#991B1B]' : 'bg-[#1E3A5F] hover:bg-[#152B47]'
            }`}
          >
            {loading ? 'Processing…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none no-print">
      {toasts.map((t) => {
        const Icon = t.type === 'success' ? CheckCircle2 : t.type === 'error' ? AlertCircle : Info;
        const accent =
          t.type === 'success'
            ? 'text-[#15803D]'
            : t.type === 'error'
              ? 'text-[#B91C1C]'
              : 'text-[#1E3A5F]';
        return (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto flex items-start gap-3 bg-white border border-[#E4E7EC] rounded-lg px-4 py-3 shadow-lg text-sm text-[#0F172A]"
          >
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${accent}`} />
            <span className="flex-1 leading-snug">{t.text}</span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ModalShell({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto">
      <div className={`bg-white border border-[#E4E7EC] rounded-lg w-full ${maxWidth} shadow-xl my-auto`}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E4E7EC]">
          <h3 className="text-base font-semibold text-[#0F172A]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 cursor-pointer p-1"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 py-5 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
