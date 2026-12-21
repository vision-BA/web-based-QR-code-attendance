import { useCallback, useEffect, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AcademicYear, Course, Department, Semester, UserRole } from '../types.ts';
import { LoadingPanel, StatBlock, StatusText, formatShortDate } from './ui.tsx';

interface ReportResponse {
  reportType: string;
  thresholdPercent: number;
  summaryRows: {
    studentId: number;
    studentNumber: string;
    studentName: string;
    email: string;
    departmentCode: string;
    courseCode: string;
    courseTitle: string;
    present: number;
    late: number;
    absent: number;
    total: number;
    attendanceRate: number;
    standing: string;
  }[];
  detailedRows: {
    recordId: number;
    sessionDate: string;
    startTime: string;
    sessionTitle: string;
    courseCode: string;
    courseTitle: string;
    departmentCode: string;
    studentNumber: string;
    studentName: string;
    status: string;
    method: string;
    markedAt: string;
    correctionReason: string;
  }[];
  totals: {
    totalRecords: number;
    present: number;
    late: number;
    absent: number;
    overallRate: number;
    lowAttendanceCount: number;
  };
}

export function ReportsView({
  role,
  institutionName,
  onToast,
}: {
  role: UserRole;
  institutionName: string;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);

  const [reportType, setReportType] = useState<'summary' | 'detailed' | 'absentees' | 'low_attendance'>('summary');
  const [departmentId, setDepartmentId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [academicYearId, setAcademicYearId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [status, setStatus] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const [dR, cR, yR] = await Promise.all([
          authFetch('/api/departments'),
          authFetch('/api/courses'),
          authFetch('/api/academic-years'),
        ]);
        const [d, c, y] = await Promise.all([dR.json(), cR.json(), yR.json()]);
        if (dR.ok) setDepartments(d.departments ?? []);
        if (cR.ok) setCourses(c.courses ?? []);
        if (yR.ok) {
          setYears(y.academicYears ?? []);
          setSemesters(y.semesters ?? []);
        }
      } catch {
        // Non-blocking lookup error
      }
    })();
  }, []);

  const buildQueryString = useCallback(() => {
    const params = new URLSearchParams();
    params.set('reportType', reportType);
    if (departmentId) params.set('departmentId', departmentId);
    if (courseId) params.set('courseId', courseId);
    if (academicYearId) params.set('academicYearId', academicYearId);
    if (semesterId) params.set('semesterId', semesterId);
    if (status) params.set('status', status);
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    return params.toString();
  }, [reportType, departmentId, courseId, academicYearId, semesterId, status, dateFrom, dateTo]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/api/reports/attendance?${buildQueryString()}`);
      const json = await res.json();
      if (!res.ok) {
        onToast('error', json.error ?? 'Failed to load report.');
        return;
      }
      setReport(json);
    } finally {
      setLoading(false);
    }
  }, [buildQueryString, onToast]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const downloadServerFile = async (format: 'csv' | 'xlsx') => {
    try {
      const res = await authFetch(`/api/reports/export/${format}?${buildQueryString()}`);
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        onToast('error', json.error ?? `Failed to export ${format.toUpperCase()} report.`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendance-${reportType}-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast('success', `Downloaded ${format.toUpperCase()} report.`);
    } catch {
      onToast('error', 'Export failed. Please try again.');
    }
  };

  const exportPdf = () => {
    if (!report) return;
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.setFontSize(14);
    doc.text(`${institutionName} — Attendance Report`, 14, 15);
    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(
      `Type: ${reportType.replace('_', ' ').toUpperCase()}  |  Generated: ${new Date().toLocaleString('en-GB')}  |  Overall Rate: ${report.totals.overallRate}%  |  Threshold: ${report.thresholdPercent}%`,
      14,
      21
    );

    const isDetailed = reportType === 'detailed' || reportType === 'absentees';
    if (isDetailed) {
      autoTable(doc, {
        startY: 27,
        head: [['Date', 'Course', 'Session', 'Student ID', 'Student Name', 'Status', 'Method']],
        body: report.detailedRows.map((r) => [
          r.sessionDate,
          r.courseCode,
          r.sessionTitle,
          r.studentNumber,
          r.studentName,
          r.status,
          r.method,
        ]),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [30, 58, 95] },
      });
    } else {
      autoTable(doc, {
        startY: 27,
        head: [['Student ID', 'Name', 'Dept', 'Course', 'Present', 'Late', 'Absent', 'Total', 'Rate %', 'Standing']],
        body: report.summaryRows.map((r) => [
          r.studentNumber,
          r.studentName,
          r.departmentCode,
          r.courseCode,
          r.present,
          r.late,
          r.absent,
          r.total,
          `${r.attendanceRate}%`,
          r.standing,
        ]),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [30, 58, 95] },
      });
    }

    doc.save(`attendance-${reportType}-${new Date().toISOString().slice(0, 10)}.pdf`);
    onToast('success', 'Downloaded PDF report.');
  };

  const isDetailed = reportType === 'detailed' || reportType === 'absentees';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">Reports & analytics</h2>
          <p className="mt-1 text-sm text-[#475467]">
            Filter attendance records and export print-ready PDF, Excel, or CSV compliance reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportPdf}
            disabled={!report}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>PDF</span>
          </button>
          <button
            type="button"
            onClick={() => void downloadServerFile('xlsx')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#344054] bg-white border border-[#D0D5DD] hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() => void downloadServerFile('csv')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#344054] bg-white border border-[#D0D5DD] hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-[#E4E7EC] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-md w-fit">
          {(
            [
              { id: 'summary', label: 'Summary (%)' },
              { id: 'detailed', label: 'Detailed records' },
              { id: 'absentees', label: 'Absentees' },
              { id: 'low_attendance', label: 'Low attendance' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setReportType(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                reportType === t.id ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475467] hover:text-[#0F172A]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          {role === 'ADMIN' ? (
            <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="px-3 py-2 text-xs border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]">
              <option value="">All departments</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          ) : null}
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className="px-3 py-2 text-xs border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]">
            <option value="">All courses</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.title}</option>)}
          </select>
          <select value={academicYearId} onChange={(e) => setAcademicYearId(e.target.value)} className="px-3 py-2 text-xs border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]">
            <option value="">All years</option>
            {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
          </select>
          <select value={semesterId} onChange={(e) => setSemesterId(e.target.value)} className="px-3 py-2 text-xs border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]">
            <option value="">All semesters</option>
            {semesters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="px-3 py-2 text-xs border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]">
            <option value="">All statuses</option>
            <option value="PRESENT">Present</option>
            <option value="LATE">Late</option>
            <option value="ABSENT">Absent</option>
          </select>
          <div className="flex items-center gap-2">
            <input type="date" aria-label="From date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full px-2.5 py-2 text-xs border border-[#D0D5DD] rounded-md bg-white" />
            <input type="date" aria-label="To date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full px-2.5 py-2 text-xs border border-[#D0D5DD] rounded-md bg-white" />
          </div>
        </div>
      </div>

      {loading || !report ? (
        <LoadingPanel />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatBlock label="Attendance percentage" value={`${report.totals.overallRate}%`} hint={`Minimum threshold ${report.thresholdPercent}%`} />
            <StatBlock label="Present records" value={report.totals.present} />
            <StatBlock label="Late / Absent" value={`${report.totals.late} / ${report.totals.absent}`} />
            <StatBlock label="Below threshold rows" value={report.totals.lowAttendanceCount} hint={`${report.totals.totalRecords} total records`} />
          </div>

          <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              {isDetailed ? (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                      <th className="px-5 py-3">Date</th>
                      <th className="px-4 py-3">Course / Session</th>
                      <th className="px-4 py-3">Student</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3">Method / Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC]">
                    {report.detailedRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-5 py-10 text-center text-sm text-[#667085]">
                          No attendance records match the selected filters.
                        </td>
                      </tr>
                    ) : (
                      report.detailedRows.map((r) => (
                        <tr key={r.recordId} className="hover:bg-[#F9FAFB]">
                          <td className="px-5 py-3 font-mono text-xs tabular-nums text-[#475467] whitespace-nowrap">
                            {formatShortDate(r.sessionDate)} · {r.startTime}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#0F172A]">{r.courseCode} — {r.sessionTitle}</div>
                            <div className="text-xs text-[#667085]">{r.departmentCode}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="text-[#0F172A]">{r.studentName}</div>
                            <div className="text-xs font-mono text-[#667085]">{r.studentNumber}</div>
                          </td>
                          <td className="px-4 py-3 text-xs"><StatusText status={r.status} /></td>
                          <td className="px-5 py-3 text-xs text-[#667085]">
                            <div>{r.method.replace('_', ' ')}</div>
                            {r.correctionReason ? <div className="text-[#475467]">{r.correctionReason}</div> : null}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                      <th className="px-5 py-3">Student</th>
                      <th className="px-4 py-3">Course</th>
                      <th className="px-4 py-3 text-right">Present</th>
                      <th className="px-4 py-3 text-right">Late</th>
                      <th className="px-4 py-3 text-right">Absent</th>
                      <th className="px-4 py-3 text-right">Attendance %</th>
                      <th className="px-5 py-3">Standing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC]">
                    {report.summaryRows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-5 py-10 text-center text-sm text-[#667085]">
                          No summary records match the selected filters.
                        </td>
                      </tr>
                    ) : (
                      report.summaryRows.map((r) => (
                        <tr key={`${r.studentId}-${r.courseCode}`} className="hover:bg-[#F9FAFB]">
                          <td className="px-5 py-3">
                            <div className="font-medium text-[#0F172A]">{r.studentName}</div>
                            <div className="text-xs font-mono text-[#667085]">{r.studentNumber} · {r.departmentCode}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#0F172A]">{r.courseCode}</div>
                            <div className="text-xs text-[#667085]">{r.courseTitle}</div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#15803D]">{r.present}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B45309]">{r.late}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B91C1C]">{r.absent}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                            {r.attendanceRate}%
                          </td>
                          <td className="px-5 py-3 text-xs"><StatusText status={r.standing} /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
