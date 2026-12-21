import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Copy, Edit3, Plus, QrCode, RefreshCw, Square } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { Course, SessionSummary, UserRole } from '../types.ts';
import {
  ConfirmDialog,
  EmptyState,
  LoadingPanel,
  ModalShell,
  StatusText,
  formatDateTime,
  formatShortDate,
} from './ui.tsx';

interface RosterEntry {
  studentId: number;
  studentNumber: string;
  fullName: string;
  email: string;
  recordId: number | null;
  status: 'PRESENT' | 'LATE' | 'ABSENT' | 'PENDING';
  method: string | null;
  markedAt: string | null;
  correctionReason: string | null;
}

interface QrPayloadState {
  qrDataUrl: string;
  qrPayload: string;
  tokenPreview: string;
  remainingSeconds: number;
  intervalSeconds: number;
  registeredCount: number;
  enrolledCount: number;
}

export function QrSessionView({
  role,
  initialSessionId,
  onClearInitialSession,
  onToast,
}: {
  role: UserRole;
  initialSessionId: number | null;
  onClearInitialSession: () => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'CLOSED'>('ALL');
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(initialSessionId);

  const [sessionDetail, setSessionDetail] = useState<{
    session: SessionSummary;
    summary: {
      enrolledCount: number;
      presentCount: number;
      lateCount: number;
      absentCount: number;
      pendingCount: number;
      attendanceRate: number;
    };
    roster: RosterEntry[];
  } | null>(null);

  const [qrState, setQrState] = useState<QrPayloadState | null>(null);
  const [countdown, setCountdown] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [newCourseId, setNewCourseId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newVenue, setNewVenue] = useState('Main Lecture Hall');
  const [newDuration, setNewDuration] = useState('60');
  const [newLate, setNewLate] = useState('15');
  const [newInterval, setNewInterval] = useState('30');
  const [newDate, setNewDate] = useState(new Date().toISOString().slice(0, 10));
  const [newTime, setNewTime] = useState(new Date().toTimeString().slice(0, 5));
  const [creating, setCreating] = useState(false);

  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [closing, setClosing] = useState(false);

  const [correctTarget, setCorrectTarget] = useState<RosterEntry | null>(null);
  const [correctStatus, setCorrectStatus] = useState<'PRESENT' | 'LATE' | 'ABSENT'>('PRESENT');
  const [correctReason, setCorrectReason] = useState('');
  const [savingCorrection, setSavingCorrection] = useState(false);

  const canManage = role === 'LECTURER' || role === 'ADMIN';

  const loadList = useCallback(async () => {
    try {
      const [sRes, cRes] = await Promise.all([
        authFetch('/api/sessions'),
        authFetch('/api/courses'),
      ]);
      const sJson = await sRes.json();
      const cJson = await cRes.json();
      if (sRes.ok) setSessions(sJson.sessions ?? []);
      if (cRes.ok) {
        const list = cJson.courses ?? [];
        setCourses(list);
        if (list.length > 0 && !newCourseId) setNewCourseId(String(list[0].id));
      }
    } catch {
      onToast('error', 'Failed to load attendance sessions.');
    } finally {
      setLoading(false);
    }
  }, [newCourseId, onToast]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (initialSessionId) {
      setSelectedSessionId(initialSessionId);
      onClearInitialSession();
    }
  }, [initialSessionId, onClearInitialSession]);

  const loadSessionDetail = useCallback(async (id: number) => {
    try {
      const res = await authFetch(`/api/sessions/${id}`);
      const json = await res.json();
      if (!res.ok) {
        onToast('error', json.error ?? 'Failed to load session.');
        setSelectedSessionId(null);
        return;
      }
      setSessionDetail(json);
    } catch {
      onToast('error', 'Unable to refresh session roster.');
    }
  }, [onToast]);

  const rotateQr = useCallback(async (id: number) => {
    if (!canManage) return;
    try {
      const res = await authFetch(`/api/sessions/${id}/qr`);
      const json = await res.json();
      if (!res.ok) {
        setQrState(null);
        return;
      }
      setQrState(json);
      setCountdown(json.remainingSeconds ?? json.intervalSeconds ?? 30);
    } catch {
      // Keep last valid state briefly on transient failure
    }
  }, [canManage]);

  useEffect(() => {
    if (!selectedSessionId) {
      setSessionDetail(null);
      setQrState(null);
      return;
    }
    void loadSessionDetail(selectedSessionId);
    if (canManage) void rotateQr(selectedSessionId);

    const rosterTimer = setInterval(() => {
      void loadSessionDetail(selectedSessionId);
    }, 5000);
    return () => clearInterval(rosterTimer);
  }, [selectedSessionId, loadSessionDetail, rotateQr, canManage]);

  // Countdown + auto-refresh QR without page reload
  useEffect(() => {
    if (!selectedSessionId || !sessionDetail || sessionDetail.session.status !== 'ACTIVE' || !canManage) {
      return;
    }
    const tick = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          void rotateQr(selectedSessionId);
          return qrState?.intervalSeconds ?? 30;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(tick);
  }, [selectedSessionId, sessionDetail, canManage, rotateQr, qrState?.intervalSeconds]);

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCourseId || !newTitle.trim()) return;
    setCreating(true);
    try {
      const res = await authFetch('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({
          courseId: Number(newCourseId),
          title: newTitle.trim(),
          venue: newVenue.trim(),
          sessionDate: newDate,
          startTime: newTime,
          durationMinutes: Number(newDuration),
          lateThresholdMinutes: Number(newLate),
          qrIntervalSeconds: Number(newInterval),
          activateImmediately: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onToast('error', json.error ?? 'Failed to create session.');
        return;
      }
      onToast('success', 'Attendance session started with dynamic QR code.');
      setCreateOpen(false);
      setNewTitle('');
      await loadList();
      setSelectedSessionId(json.session.id);
    } finally {
      setCreating(false);
    }
  };

  const handleCloseSession = async () => {
    if (!selectedSessionId) return;
    setClosing(true);
    try {
      const res = await authFetch(`/api/sessions/${selectedSessionId}/close`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) {
        onToast('error', json.error ?? 'Failed to close session.');
        return;
      }
      onToast(
        'success',
        `Session closed. ${json.absentMarked} unrecorded student(s) automatically marked absent.`
      );
      setCloseConfirmOpen(false);
      setQrState(null);
      await Promise.all([loadSessionDetail(selectedSessionId), loadList()]);
    } finally {
      setClosing(false);
    }
  };

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSessionId || !correctTarget || correctReason.trim().length < 5) return;
    setSavingCorrection(true);
    try {
      const endpoint = correctTarget.recordId
        ? `/api/attendance/${correctTarget.recordId}/correct`
        : `/api/sessions/${selectedSessionId}/manual-mark`;
      const method = correctTarget.recordId ? 'PATCH' : 'POST';
      const body = correctTarget.recordId
        ? { status: correctStatus, reason: correctReason.trim() }
        : { studentId: correctTarget.studentId, status: correctStatus, reason: correctReason.trim() };

      const res = await authFetch(endpoint, {
        method,
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        onToast('error', json.error ?? 'Failed to update attendance record.');
        return;
      }
      onToast('success', `Updated ${correctTarget.fullName} to ${correctStatus} (logged in audit history).`);
      setCorrectTarget(null);
      setCorrectReason('');
      await loadSessionDetail(selectedSessionId);
    } finally {
      setSavingCorrection(false);
    }
  };

  const copyPayload = async () => {
    if (!qrState?.qrPayload) return;
    try {
      await navigator.clipboard.writeText(qrState.qrPayload);
      onToast('info', 'Current dynamic QR payload copied for testing.');
    } catch {
      onToast('error', 'Unable to copy to clipboard.');
    }
  };

  if (loading) return <LoadingPanel />;

  // --- Detail & Live QR Projector View ---
  if (selectedSessionId && sessionDetail) {
    const { session, summary, roster } = sessionDetail;
    const isActive = session.status === 'ACTIVE';
    const progressPct = qrState
      ? Math.max(0, Math.min(100, (countdown / Math.max(1, qrState.intervalSeconds)) * 100))
      : 0;

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => setSelectedSessionId(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475467] hover:text-[#0F172A] cursor-pointer mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to all sessions</span>
            </button>
            <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight truncate">
              {session.courseCode} — {session.title}
            </h2>
            <p className="text-xs text-[#667085] mt-1 tabular-nums">
              {session.venue} · {formatShortDate(session.sessionDate)} at {session.startTime} · Duration {session.durationMinutes} min · Late after {session.lateThresholdMinutes} min · <StatusText status={session.status} />
            </p>
          </div>
          {canManage && isActive ? (
            <button
              type="button"
              onClick={() => setCloseConfirmOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Close session</span>
            </button>
          ) : null}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {isActive && canManage ? (
            <div className="lg:col-span-5 bg-white border border-[#E4E7EC] rounded-lg p-6 text-center">
              <div className="text-xs font-medium text-[#667085]">Dynamic session QR code</div>
              <div className="mt-4 flex justify-center">
                {qrState?.qrDataUrl ? (
                  <img
                    src={qrState.qrDataUrl}
                    alt={`Dynamic QR code for ${session.courseCode}`}
                    className="w-64 h-64 sm:w-72 sm:h-72 border border-[#E4E7EC] rounded-md p-2 bg-white"
                  />
                ) : (
                  <div className="w-64 h-64 rounded-md bg-slate-100 flex items-center justify-center text-sm text-[#667085]">
                    Generating token…
                  </div>
                )}
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between text-xs text-[#475467] font-mono tabular-nums mb-1.5">
                  <span>Refreshes in {countdown}s</span>
                  <span>
                    {summary.presentCount + summary.lateCount}/{summary.enrolledCount} registered
                  </span>
                </div>
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#1E3A5F] transition-all duration-700"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              {qrState ? (
                <div className="mt-4 pt-4 border-t border-[#E4E7EC] flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void rotateQr(session.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#344054] bg-white border border-[#D0D5DD] rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Rotate now</span>
                  </button>
                  <button
                    type="button"
                    onClick={copyPayload}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#344054] bg-white border border-[#D0D5DD] rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy code payload</span>
                  </button>
                </div>
              ) : null}

              <p className="mt-3 text-[11px] text-[#667085]">
                Token prefix <span className="font-mono">{qrState?.tokenPreview ?? '—'}</span> · No personal data embedded
              </p>
            </div>
          ) : null}

          <div className={`${isActive && canManage ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-4`}>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white border border-[#E4E7EC] rounded-lg px-4 py-3">
                <div className="text-xs text-[#667085]">Present</div>
                <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#15803D]">{summary.presentCount}</div>
              </div>
              <div className="bg-white border border-[#E4E7EC] rounded-lg px-4 py-3">
                <div className="text-xs text-[#667085]">Late</div>
                <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#B45309]">{summary.lateCount}</div>
              </div>
              <div className="bg-white border border-[#E4E7EC] rounded-lg px-4 py-3">
                <div className="text-xs text-[#667085]">Absent</div>
                <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#B91C1C]">{summary.absentCount}</div>
              </div>
              <div className="bg-white border border-[#E4E7EC] rounded-lg px-4 py-3">
                <div className="text-xs text-[#667085]">Turnout</div>
                <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#0F172A]">{summary.attendanceRate}%</div>
              </div>
            </div>

            <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E4E7EC] flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#0F172A]">Course roster ({roster.length})</h3>
                <span className="text-xs text-[#667085]">
                  {isActive ? 'Updates automatically' : 'Finalized record'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                      <th className="px-4 py-2.5">Student</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Timestamp</th>
                      {canManage ? <th className="px-4 py-2.5 text-right">Edit</th> : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC]">
                    {roster.map((r) => (
                      <tr key={r.studentId} className="hover:bg-[#F9FAFB]">
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-[#0F172A]">{r.fullName}</div>
                          <div className="text-xs font-mono text-[#667085]">{r.studentNumber}</div>
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          <StatusText status={r.status} />
                          {r.correctionReason ? (
                            <div className="text-[11px] text-[#667085] mt-0.5 max-w-[200px] truncate" title={r.correctionReason}>
                              {r.correctionReason}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-[#667085] whitespace-nowrap">
                          {r.markedAt ? formatDateTime(r.markedAt) : '—'}
                        </td>
                        {canManage ? (
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setCorrectTarget(r);
                                setCorrectStatus(r.status === 'PENDING' ? 'PRESENT' : r.status);
                                setCorrectReason('');
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] hover:underline cursor-pointer whitespace-nowrap"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>{r.recordId ? 'Correct' : 'Mark'}</span>
                            </button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <ConfirmDialog
          open={closeConfirmOpen}
          title="Close attendance session?"
          message={`Closing "${session.title}" immediately invalidates all QR codes and automatically marks ${summary.pendingCount} unrecorded student(s) as Absent.`}
          confirmLabel="Close session"
          destructive
          loading={closing}
          onConfirm={() => void handleCloseSession()}
          onCancel={() => setCloseConfirmOpen(false)}
        />

        <ModalShell
          open={!!correctTarget}
          title={correctTarget?.recordId ? 'Correct attendance record' : 'Manual attendance entry'}
          onClose={() => setCorrectTarget(null)}
        >
          {correctTarget ? (
            <form onSubmit={handleSaveCorrection} className="space-y-4">
              <div className="text-sm text-[#475467]">
                Student: <span className="font-medium text-[#0F172A]">{correctTarget.fullName}</span> ({correctTarget.studentNumber})
              </div>
              <div>
                <label className="block text-xs font-medium text-[#344054] mb-1.5">Updated status</label>
                <select
                  value={correctStatus}
                  onChange={(e) => setCorrectStatus(e.target.value as 'PRESENT' | 'LATE' | 'ABSENT')}
                  className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
                >
                  <option value="PRESENT">Present</option>
                  <option value="LATE">Late</option>
                  <option value="ABSENT">Absent</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#344054] mb-1.5">
                  Reason for change (recorded in audit log)
                </label>
                <textarea
                  value={correctReason}
                  onChange={(e) => setCorrectReason(e.target.value)}
                  required
                  minLength={5}
                  rows={3}
                  placeholder="e.g., Medical excuse submitted, or student verified in hall with dead battery"
                  className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setCorrectTarget(null)}
                  className="px-4 py-2 text-sm font-medium text-[#344054] bg-white border border-[#D0D5DD] rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCorrection || correctReason.trim().length < 5}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer disabled:opacity-50"
                >
                  {savingCorrection ? 'Saving…' : 'Save & log change'}
                </button>
              </div>
            </form>
          ) : null}
        </ModalShell>
      </div>
    );
  }

  // --- Sessions List View ---
  const filteredSessions = sessions.filter((s) =>
    statusFilter === 'ALL' ? true : statusFilter === 'ACTIVE' ? s.status === 'ACTIVE' : s.status !== 'ACTIVE'
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">Attendance sessions</h2>
          <p className="mt-1 text-sm text-[#475467]">
            Create lecture sessions, display auto-refreshing dynamic QR codes, and finalize rosters.
          </p>
        </div>
        {canManage ? (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New session</span>
          </button>
        ) : null}
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md w-fit">
        {(['ALL', 'ACTIVE', 'CLOSED'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setStatusFilter(tab)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === tab ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475467] hover:text-[#0F172A]'
            }`}
          >
            {tab === 'ALL' ? 'All sessions' : tab === 'ACTIVE' ? 'Active' : 'Closed / Expired'}
          </button>
        ))}
      </div>

      {filteredSessions.length === 0 ? (
        <EmptyState
          title="No attendance sessions found"
          description="Create a new attendance session for one of your assigned courses to generate a dynamic QR code."
          action={
            canManage ? (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer"
              >
                Create session
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                  <th className="px-5 py-3">Date & Time</th>
                  <th className="px-4 py-3">Course / Lecture</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Present</th>
                  <th className="px-4 py-3 text-right">Late</th>
                  <th className="px-4 py-3 text-right">Absent</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {filteredSessions.map((s) => (
                  <tr key={s.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-3 font-mono text-xs tabular-nums text-[#475467] whitespace-nowrap">
                      {formatShortDate(s.sessionDate)} · {s.startTime}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#0F172A]">
                        <span className="font-mono text-xs text-[#667085] mr-2">{s.courseCode}</span>
                        {s.title}
                      </div>
                      <div className="text-xs text-[#667085]">{s.venue} · {s.lecturerName}</div>
                    </td>
                    <td className="px-4 py-3 text-xs"><StatusText status={s.status} /></td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#15803D]">{s.presentCount}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B45309]">{s.lateCount}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B91C1C]">{s.absentCount}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedSessionId(s.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        {s.status === 'ACTIVE' && canManage ? <QrCode className="w-3.5 h-3.5" /> : null}
                        <span>{s.status === 'ACTIVE' && canManage ? 'Project QR' : 'View roster'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ModalShell open={createOpen} title="Create attendance session" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreateSession} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#344054] mb-1.5">Course</label>
            <select
              value={newCourseId}
              onChange={(e) => setNewCourseId(e.target.value)}
              required
              className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#344054] mb-1.5">Session title</label>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g., Lecture 6 — Transactions & Concurrency"
              className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#344054] mb-1.5">Lecture venue</label>
            <input
              type="text"
              required
              value={newVenue}
              onChange={(e) => setNewVenue(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#344054] mb-1.5">Date</label>
              <input
                type="date"
                required
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#344054] mb-1.5">Start time</label>
              <input
                type="time"
                required
                value={newTime}
                onChange={(e) => setNewTime(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#344054] mb-1.5">Duration (min)</label>
              <input
                type="number"
                min={10}
                max={240}
                value={newDuration}
                onChange={(e) => setNewDuration(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#344054] mb-1.5">Late after (min)</label>
              <input
                type="number"
                min={0}
                max={120}
                value={newLate}
                onChange={(e) => setNewLate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#344054] mb-1.5">QR refresh (s)</label>
              <input
                type="number"
                min={10}
                max={120}
                value={newInterval}
                onChange={(e) => setNewInterval(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-sm font-medium text-[#344054] bg-white border border-[#D0D5DD] rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer disabled:opacity-50"
            >
              {creating ? 'Starting…' : 'Start session & generate QR'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
