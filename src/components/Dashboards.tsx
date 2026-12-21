import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { QrCode, ArrowUpRight, Plus } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { NavPage, SessionSummary } from '../types.ts';
import {
  EmptyState,
  LoadingPanel,
  StatBlock,
  StatusText,
  formatDateTime,
  formatShortDate,
} from './ui.tsx';

// --- Administrator Dashboard ---
export function AdminDashboard({
  onNavigate,
}: {
  onNavigate: (page: NavPage) => void;
}) {
  const [data, setData] = useState<{
    kpis: {
      totalStudents: number;
      totalLecturers: number;
      totalDepartments: number;
      totalCourses: number;
      totalSessions: number;
      activeSessions: number;
      overallAttendanceRate: number;
      presentTotal: number;
      lateTotal: number;
      absentTotal: number;
    };
    thresholdPercent: number;
    departmentSummaries: {
      id: number;
      code: string;
      name: string;
      courses: number;
      sessions: number;
      present: number;
      late: number;
      absent: number;
      attendanceRate: number;
    }[];
    trend: { date: string; present: number; late: number; absent: number; rate: number }[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    authFetch('/api/dashboard/admin')
      .then(async (r) => {
        const json = await r.json();
        if (!r.ok) throw new Error(json.error || 'Failed to load admin statistics.');
        if (active) setData(json);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load dashboard.');
      });
    return () => {
      active = false;
    };
  }, []);

  if (error) {
    return (
      <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-lg px-5 py-4 text-sm">
        {error}
      </div>
    );
  }
  if (!data) return <LoadingPanel />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">Institutional overview</h2>
          <p className="mt-1 text-sm text-[#475467]">
            System-wide enrollment, attendance sessions, and departmental compliance ({data.thresholdPercent}% minimum threshold).
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#344054] bg-white border border-[#D0D5DD] rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
        >
          <span>Open reports</span>
          <ArrowUpRight className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatBlock
          label="Overall attendance rate"
          value={`${data.kpis.overallAttendanceRate}%`}
          hint={`${data.kpis.presentTotal + data.kpis.lateTotal} attended of ${data.kpis.presentTotal + data.kpis.lateTotal + data.kpis.absentTotal}`}
        />
        <StatBlock
          label="Registered students"
          value={data.kpis.totalStudents}
          hint={`${data.kpis.totalDepartments} departments`}
        />
        <StatBlock
          label="Academic faculty & courses"
          value={`${data.kpis.totalLecturers} / ${data.kpis.totalCourses}`}
          hint="Lecturers / Active courses"
        />
        <StatBlock
          label="Attendance sessions"
          value={data.kpis.totalSessions}
          hint={`${data.kpis.activeSessions} currently active`}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-[#E4E7EC] rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#0F172A]">Institutional attendance trend</h3>
          <p className="text-xs text-[#667085] mt-0.5">Percentage of enrolled students marked present or late by session date</p>
          <div className="h-64 mt-4">
            {data.trend.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.trend} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#667085' }} tickFormatter={(v) => String(v).slice(5)} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#667085' }} unit="%" />
                  <Tooltip
                    formatter={(val) => [`${val}%`, 'Attendance']}
                    contentStyle={{ borderColor: '#E4E7EC', borderRadius: 6, fontSize: 12 }}
                  />
                  <Line type="monotone" dataKey="rate" stroke="#1E3A5F" strokeWidth={2} dot={{ r: 3, fill: '#1E3A5F' }} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-[#667085]">No session data recorded yet.</div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-[#E4E7EC] rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#0F172A]">Attendance by department</h3>
          <p className="text-xs text-[#667085] mt-0.5">Cumulative percentage across active courses</p>
          <div className="h-64 mt-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.departmentSummaries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" vertical={false} />
                <XAxis dataKey="code" tick={{ fontSize: 11, fill: '#667085' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#667085' }} unit="%" />
                <Tooltip
                  formatter={(val) => [`${val}%`, 'Rate']}
                  contentStyle={{ borderColor: '#E4E7EC', borderRadius: 6, fontSize: 12 }}
                />
                <Bar dataKey="attendanceRate" fill="#1E3A5F" radius={[4, 4, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E7EC]">
          <h3 className="text-sm font-semibold text-[#0F172A]">Departmental attendance summary</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                <th className="px-5 py-3">Department</th>
                <th className="px-4 py-3 text-right">Courses</th>
                <th className="px-4 py-3 text-right">Sessions</th>
                <th className="px-4 py-3 text-right">Present</th>
                <th className="px-4 py-3 text-right">Late</th>
                <th className="px-4 py-3 text-right">Absent</th>
                <th className="px-5 py-3 text-right">Attendance Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC]">
              {data.departmentSummaries.map((d) => (
                <tr key={d.id} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-3 font-medium text-[#0F172A]">
                    {d.name} <span className="text-xs font-mono text-[#667085] ml-1.5">{d.code}</span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#475467]">{d.courses}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#475467]">{d.sessions}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#15803D]">{d.present}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B45309]">{d.late}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B91C1C]">{d.absent}</td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                    {d.attendanceRate}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// --- Lecturer Dashboard ---
export function LecturerDashboard({
  onOpenSession,
  onNavigate,
}: {
  onOpenSession: (sessionId: number) => void;
  onNavigate: (page: NavPage) => void;
}) {
  const [data, setData] = useState<{
    kpis: {
      assignedCourses: number;
      activeSessions: number;
      averageRate: number;
      totalEnrolled: number;
      present: number;
      late: number;
      absent: number;
    };
    assignedCourses: {
      id: number;
      code: string;
      title: string;
      semesterName: string;
      enrolledCount: number;
      sessionCount: number;
      presentCount: number;
      lateCount: number;
      absentCount: number;
      attendanceRate: number;
    }[];
    activeSessions: SessionSummary[];
    recentSessions: SessionSummary[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    authFetch('/api/dashboard/lecturer')
      .then(async (r) => {
        const json = await r.json();
        if (!r.ok) throw new Error(json.error || 'Failed to load lecturer dashboard.');
        if (active) setData(json);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load dashboard.');
      });
    return () => {
      active = false;
    };
  }, []);

  if (error) {
    return (
      <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-lg px-5 py-4 text-sm">
        {error}
      </div>
    );
  }
  if (!data) return <LoadingPanel />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">Teaching dashboard</h2>
          <p className="mt-1 text-sm text-[#475467]">
            Monitor assigned courses, active QR attendance sessions, and student turnout.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('sessions')}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Manage sessions</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatBlock label="Assigned courses" value={data.kpis.assignedCourses} hint={`${data.kpis.totalEnrolled} total enrollments`} />
        <StatBlock label="Active sessions" value={data.kpis.activeSessions} hint="Live QR codes running" />
        <StatBlock label="Average attendance" value={`${data.kpis.averageRate}%`} hint={`${data.kpis.present} present · ${data.kpis.late} late`} />
        <StatBlock label="Total absences" value={data.kpis.absent} hint="Across closed sessions" />
      </div>

      {data.activeSessions.length > 0 ? (
        <div className="bg-white border border-[#E4E7EC] rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#0F172A]">Active attendance sessions</h3>
          <div className="mt-4 divide-y divide-[#E4E7EC]">
            {data.activeSessions.map((s) => (
              <div key={s.id} className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#0F172A]">
                    <span className="font-mono text-[#1E3A5F] mr-2">{s.courseCode}</span>
                    {s.title}
                  </div>
                  <div className="text-xs text-[#667085] mt-0.5 tabular-nums">
                    {s.venue} · {s.sessionDate} at {s.startTime} · {s.presentCount + s.lateCount} of {s.enrolledCount} registered
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenSession(s.id)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap shrink-0"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Display dynamic QR</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E7EC]">
          <h3 className="text-sm font-semibold text-[#0F172A]">Assigned courses</h3>
        </div>
        {data.assignedCourses.length === 0 ? (
          <div className="p-6 text-sm text-[#667085]">No courses are currently assigned to your account.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                  <th className="px-5 py-3">Course</th>
                  <th className="px-4 py-3 text-right">Enrolled</th>
                  <th className="px-4 py-3 text-right">Sessions</th>
                  <th className="px-4 py-3 text-right">Present</th>
                  <th className="px-4 py-3 text-right">Late</th>
                  <th className="px-4 py-3 text-right">Absent</th>
                  <th className="px-5 py-3 text-right">Attendance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {data.assignedCourses.map((c) => (
                  <tr key={c.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-3">
                      <div className="font-medium text-[#0F172A]">
                        <span className="font-mono text-xs text-[#667085] mr-2">{c.code}</span>
                        {c.title}
                      </div>
                      <div className="text-xs text-[#667085]">{c.semesterName}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#475467]">{c.enrolledCount}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#475467]">{c.sessionCount}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#15803D]">{c.presentCount}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B45309]">{c.lateCount}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B91C1C]">{c.absentCount}</td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                      {c.attendanceRate}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E7EC]">
          <h3 className="text-sm font-semibold text-[#0F172A]">Recent lecture sessions</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                <th className="px-5 py-3">Date</th>
                <th className="px-4 py-3">Course / Session</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Registered</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC]">
              {data.recentSessions.map((s) => (
                <tr key={s.id} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-3 font-mono text-xs tabular-nums text-[#475467] whitespace-nowrap">
                    {formatShortDate(s.sessionDate)} · {s.startTime}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[#0F172A]">{s.courseCode} — {s.title}</div>
                    <div className="text-xs text-[#667085]">{s.venue}</div>
                  </td>
                  <td className="px-4 py-3 text-xs"><StatusText status={s.status} /></td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#475467]">
                    {s.presentCount + s.lateCount}/{s.enrolledCount}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => onOpenSession(s.id)}
                      className="text-xs font-medium text-[#1E3A5F] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      {s.status === 'ACTIVE' ? 'Open live QR' : 'View roster'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// --- Student Dashboard ---
export function StudentDashboard({
  onNavigate,
}: {
  onNavigate: (page: NavPage) => void;
}) {
  const [data, setData] = useState<{
    kpis: {
      enrolledCourses: number;
      attendedSessions: number;
      missedSessions: number;
      overallRate: number;
    };
    thresholdPercent: number;
    courses: {
      courseId: number;
      courseCode: string;
      courseTitle: string;
      credits: number;
      attendedSessions: number;
      lateSessions: number;
      missedSessions: number;
      totalSessions: number;
      attendanceRate: number;
    }[];
    activeSessions: {
      id: number;
      courseCode: string;
      courseTitle: string;
      title: string;
      venue: string | null;
      sessionDate: string;
      startTime: string;
      alreadyMarked: boolean;
      markedStatus: string | null;
    }[];
    history: {
      sessionId: number;
      courseCode: string;
      courseTitle: string;
      title: string;
      sessionDate: string;
      startTime: string;
      status: string;
      method: string;
      markedAt: string | null;
      correctionReason: string | null;
    }[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    authFetch('/api/dashboard/student')
      .then(async (r) => {
        const json = await r.json();
        if (!r.ok) throw new Error(json.error || 'Failed to load student attendance.');
        if (active) setData(json);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load dashboard.');
      });
    return () => {
      active = false;
    };
  }, []);

  if (error) {
    return (
      <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-lg px-5 py-4 text-sm">
        {error}
      </div>
    );
  }
  if (!data) return <LoadingPanel />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">My attendance</h2>
          <p className="mt-1 text-sm text-[#475467]">
            Personal course attendance standings and verified session history. Required minimum is {data.thresholdPercent}%.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('scanner')}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap shrink-0 min-h-[42px]"
        >
          <QrCode className="w-4 h-4" />
          <span>Scan QR code</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatBlock label="Overall attendance" value={`${data.kpis.overallRate}%`} hint={data.kpis.overallRate >= data.thresholdPercent ? 'Meeting requirement' : 'Below minimum threshold'} />
        <StatBlock label="Enrolled courses" value={data.kpis.enrolledCourses} />
        <StatBlock label="Attended sessions" value={data.kpis.attendedSessions} hint="Present and late" />
        <StatBlock label="Missed sessions" value={data.kpis.missedSessions} hint="Marked absent" />
      </div>

      {data.activeSessions.length > 0 ? (
        <div className="bg-white border border-[#E4E7EC] rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#0F172A]">Open lecture check-ins</h3>
          <div className="mt-3 divide-y divide-[#E4E7EC]">
            {data.activeSessions.map((s) => (
              <div key={s.id} className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-[#0F172A]">
                    <span className="font-mono text-[#1E3A5F] mr-2">{s.courseCode}</span>
                    {s.title}
                  </div>
                  <div className="text-xs text-[#667085] mt-0.5">
                    {s.venue} · Started at {s.startTime}
                  </div>
                </div>
                {s.alreadyMarked ? (
                  <div className="text-xs">
                    Recorded as <StatusText status={s.markedStatus ?? 'PRESENT'} />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate('scanner')}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Scan to register</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E7EC]">
          <h3 className="text-sm font-semibold text-[#0F172A]">Attendance by enrolled course</h3>
        </div>
        {data.courses.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No enrolled courses"
              description="Once the registrar enrolls you in courses, your attendance progress will appear here."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                  <th className="px-5 py-3">Course</th>
                  <th className="px-4 py-3 text-right">Attended</th>
                  <th className="px-4 py-3 text-right">Missed</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Percentage</th>
                  <th className="px-5 py-3">Standing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {data.courses.map((c) => {
                  const standing =
                    c.totalSessions === 0 || c.attendanceRate >= data.thresholdPercent
                      ? 'Satisfactory'
                      : 'Below Threshold';
                  return (
                    <tr key={c.courseId} className="hover:bg-[#F9FAFB]">
                      <td className="px-5 py-3">
                        <div className="font-medium text-[#0F172A]">
                          <span className="font-mono text-xs text-[#667085] mr-2">{c.courseCode}</span>
                          {c.courseTitle}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#15803D]">{c.attendedSessions}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B91C1C]">{c.missedSessions}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#475467]">{c.totalSessions}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                        {c.attendanceRate}%
                      </td>
                      <td className="px-5 py-3 text-xs"><StatusText status={standing} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E7EC]">
          <h3 className="text-sm font-semibold text-[#0F172A]">Personal attendance history</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                <th className="px-5 py-3">Date</th>
                <th className="px-4 py-3">Course / Lecture</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-5 py-3">Recorded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC]">
              {data.history.map((h) => (
                <tr key={h.sessionId} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-3 font-mono text-xs tabular-nums text-[#475467] whitespace-nowrap">
                    {formatShortDate(h.sessionDate)} · {h.startTime}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[#0F172A]">{h.courseCode} — {h.title}</div>
                    {h.correctionReason ? (
                      <div className="text-xs text-[#667085] mt-0.5">Note: {h.correctionReason}</div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-xs"><StatusText status={h.status} /></td>
                  <td className="px-5 py-3 font-mono text-xs tabular-nums text-[#667085] whitespace-nowrap">
                    {h.markedAt ? formatDateTime(h.markedAt) : 'Auto-closed'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// --- HOD Dashboard ---
export function HodDashboard({
  onNavigate,
}: {
  onNavigate: (page: NavPage) => void;
}) {
  const [data, setData] = useState<{
    department: { id: number; code: string; name: string };
    thresholdPercent: number;
    kpis: {
      totalStudents: number;
      totalCourses: number;
      totalLecturers: number;
      totalSessions: number;
      departmentRate: number;
      lowAttendanceCount: number;
    };
    courseComparisons: {
      id: number;
      code: string;
      title: string;
      sessions: number;
      present: number;
      late: number;
      absent: number;
      attendanceRate: number;
    }[];
    lowAttendanceStudents: {
      id: number;
      studentNumber: string;
      fullName: string;
      program: string;
      yearOfStudy: number;
      attended: number;
      absent: number;
      total: number;
      attendanceRate: number;
    }[];
    trend: { date: string; rate: number }[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    authFetch('/api/dashboard/hod')
      .then(async (r) => {
        const json = await r.json();
        if (!r.ok) throw new Error(json.error || 'Failed to load departmental analytics.');
        if (active) setData(json);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load dashboard.');
      });
    return () => {
      active = false;
    };
  }, []);

  if (error) {
    return (
      <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-lg px-5 py-4 text-sm">
        {error}
      </div>
    );
  }
  if (!data) return <LoadingPanel />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">
            {data.department.name} ({data.department.code})
          </h2>
          <p className="mt-1 text-sm text-[#475467]">
            Departmental attendance oversight, course comparisons, and students below the {data.thresholdPercent}% compliance threshold.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#344054] bg-white border border-[#D0D5DD] rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
        >
          <span>Department reports</span>
          <ArrowUpRight className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatBlock label="Department rate" value={`${data.kpis.departmentRate}%`} hint={`${data.kpis.totalSessions} total sessions`} />
        <StatBlock label="Enrolled students" value={data.kpis.totalStudents} hint={`${data.kpis.totalLecturers} lecturers`} />
        <StatBlock label="Active courses" value={data.kpis.totalCourses} />
        <StatBlock label="Below threshold" value={data.kpis.lowAttendanceCount} hint={`Under ${data.thresholdPercent}% attendance`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white border border-[#E4E7EC] rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#0F172A]">Course attendance comparison</h3>
          <div className="h-64 mt-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.courseComparisons} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" vertical={false} />
                <XAxis dataKey="code" tick={{ fontSize: 11, fill: '#667085' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#667085' }} unit="%" />
                <Tooltip formatter={(val) => [`${val}%`, 'Rate']} contentStyle={{ borderColor: '#E4E7EC', borderRadius: 6, fontSize: 12 }} />
                <Bar dataKey="attendanceRate" fill="#1E3A5F" radius={[4, 4, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-6 bg-white border border-[#E4E7EC] rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#0F172A]">Department trend over time</h3>
          <div className="h-64 mt-4">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.trend} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#667085' }} tickFormatter={(v) => String(v).slice(5)} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#667085' }} unit="%" />
                <Tooltip formatter={(val) => [`${val}%`, 'Rate']} contentStyle={{ borderColor: '#E4E7EC', borderRadius: 6, fontSize: 12 }} />
                <Line type="monotone" dataKey="rate" stroke="#1E3A5F" strokeWidth={2} dot={{ r: 3, fill: '#1E3A5F' }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E7EC]">
          <h3 className="text-sm font-semibold text-[#0F172A]">Students below {data.thresholdPercent}% attendance</h3>
        </div>
        {data.lowAttendanceStudents.length === 0 ? (
          <div className="p-6 text-sm text-[#667085]">All students in this department are meeting the attendance threshold.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                  <th className="px-5 py-3">Student ID</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Program</th>
                  <th className="px-4 py-3 text-right">Attended</th>
                  <th className="px-4 py-3 text-right">Absent</th>
                  <th className="px-5 py-3 text-right">Attendance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {data.lowAttendanceStudents.map((st) => (
                  <tr key={st.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-3 font-mono text-xs tabular-nums text-[#475467]">{st.studentNumber}</td>
                    <td className="px-4 py-3 font-medium text-[#0F172A]">{st.fullName}</td>
                    <td className="px-4 py-3 text-[#475467]">{st.program} · Year {st.yearOfStudy}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#475467]">{st.attended}/{st.total}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B91C1C]">{st.absent}</td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums font-semibold text-[#B91C1C]">{st.attendanceRate}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
