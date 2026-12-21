import { Router } from 'express';
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { db } from '../db/index.ts';
import {
  attendanceRecords,
  attendanceSessions,
  courses,
  departments,
  lecturerAssignments,
  semesters,
  students,
  users,
} from '../db/schema.ts';
import { type AuthRequest, requireAuth } from '../middleware/auth.ts';
import { parsePositiveInt, sanitizeCsvCell } from '../lib/security.ts';
import { calcAttendancePercent, formatDbError, getSystemSettings } from './helpers.ts';

export const reportsRouter = Router();

reportsRouter.use(requireAuth);

interface ReportQueryResult {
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

async function buildReportData(req: AuthRequest): Promise<ReportQueryResult> {
  const user = req.effectiveUser!;
  const settings = await getSystemSettings();
  const reportType = String(req.query.reportType ?? 'summary').trim().toLowerCase();

  let departmentId = parsePositiveInt(req.query.departmentId);
  const courseId = parsePositiveInt(req.query.courseId);
  const semesterId = parsePositiveInt(req.query.semesterId);
  const academicYearId = parsePositiveInt(req.query.academicYearId);
  let studentId = parsePositiveInt(req.query.studentId);
  const statusFilter = String(req.query.status ?? '').trim().toUpperCase();
  const dateFrom = String(req.query.dateFrom ?? '').trim();
  const dateTo = String(req.query.dateTo ?? '').trim();

  // Enforce strict RBAC scoping
  let allowedCourseIds: number[] | null = null;
  if (user.role === 'HOD') {
    departmentId = user.departmentId ?? -1;
  } else if (user.role === 'LECTURER') {
    if (!user.lecturerId) {
      allowedCourseIds = [];
    } else {
      const assigns = await db
        .select({ courseId: lecturerAssignments.courseId })
        .from(lecturerAssignments)
        .where(eq(lecturerAssignments.lecturerId, user.lecturerId));
      allowedCourseIds = assigns.map((a) => a.courseId);
    }
  } else if (user.role === 'STUDENT') {
    studentId = user.studentId ?? -1;
  }

  let semesterIdsFilter: number[] | null = null;
  if (semesterId) {
    semesterIdsFilter = [semesterId];
  } else if (academicYearId) {
    const sems = await db
      .select({ id: semesters.id })
      .from(semesters)
      .where(eq(semesters.academicYearId, academicYearId));
    semesterIdsFilter = sems.map((s) => s.id);
  }

  const conditions = [];
  if (departmentId) conditions.push(eq(courses.departmentId, departmentId));
  if (courseId) conditions.push(eq(courses.id, courseId));
  if (studentId) conditions.push(eq(attendanceRecords.studentId, studentId));
  if (allowedCourseIds !== null) {
    if (allowedCourseIds.length === 0) {
      return {
        reportType,
        thresholdPercent: settings.lowAttendanceThresholdPercent,
        summaryRows: [],
        detailedRows: [],
        totals: { totalRecords: 0, present: 0, late: 0, absent: 0, overallRate: 0, lowAttendanceCount: 0 },
      };
    }
    conditions.push(inArray(courses.id, allowedCourseIds));
  }
  if (semesterIdsFilter !== null) {
    if (semesterIdsFilter.length === 0) {
      return {
        reportType,
        thresholdPercent: settings.lowAttendanceThresholdPercent,
        summaryRows: [],
        detailedRows: [],
        totals: { totalRecords: 0, present: 0, late: 0, absent: 0, overallRate: 0, lowAttendanceCount: 0 },
      };
    }
    conditions.push(inArray(attendanceSessions.semesterId, semesterIdsFilter));
  }
  if (['PRESENT', 'LATE', 'ABSENT'].includes(statusFilter)) {
    conditions.push(eq(attendanceRecords.status, statusFilter as 'PRESENT' | 'LATE' | 'ABSENT'));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    conditions.push(gte(attendanceSessions.sessionDate, dateFrom));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    conditions.push(lte(attendanceSessions.sessionDate, dateTo));
  }

  const rows = await db
    .select({
      recordId: attendanceRecords.id,
      status: attendanceRecords.status,
      method: attendanceRecords.method,
      markedAt: attendanceRecords.markedAt,
      correctionReason: attendanceRecords.correctionReason,
      sessionDate: attendanceSessions.sessionDate,
      startTime: attendanceSessions.startTime,
      sessionTitle: attendanceSessions.title,
      courseId: courses.id,
      courseCode: courses.code,
      courseTitle: courses.title,
      departmentCode: departments.code,
      studentId: students.id,
      studentNumber: students.studentNumber,
      studentName: users.fullName,
      email: users.email,
    })
    .from(attendanceRecords)
    .innerJoin(attendanceSessions, eq(attendanceRecords.sessionId, attendanceSessions.id))
    .innerJoin(courses, eq(attendanceSessions.courseId, courses.id))
    .innerJoin(departments, eq(courses.departmentId, departments.id))
    .innerJoin(students, eq(attendanceRecords.studentId, students.id))
    .innerJoin(users, eq(students.userId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(attendanceSessions.sessionDate), courses.code, students.studentNumber);

  // Build detailed rows
  let detailedRows = rows.map((r) => ({
    recordId: r.recordId,
    sessionDate: r.sessionDate,
    startTime: r.startTime,
    sessionTitle: r.sessionTitle,
    courseCode: r.courseCode,
    courseTitle: r.courseTitle,
    departmentCode: r.departmentCode,
    studentNumber: r.studentNumber,
    studentName: r.studentName,
    status: r.status,
    method: r.method,
    markedAt: r.markedAt.toISOString(),
    correctionReason: r.correctionReason ?? '',
  }));

  if (reportType === 'absentees') {
    detailedRows = detailedRows.filter((r) => r.status === 'ABSENT');
  }

  // Aggregate summary per Student + Course
  const agg = new Map<
    string,
    {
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
    }
  >();

  for (const r of rows) {
    const key = `${r.studentId}-${r.courseId}`;
    const entry = agg.get(key) ?? {
      studentId: r.studentId,
      studentNumber: r.studentNumber,
      studentName: r.studentName,
      email: r.email,
      departmentCode: r.departmentCode,
      courseCode: r.courseCode,
      courseTitle: r.courseTitle,
      present: 0,
      late: 0,
      absent: 0,
    };
    if (r.status === 'PRESENT') entry.present += 1;
    if (r.status === 'LATE') entry.late += 1;
    if (r.status === 'ABSENT') entry.absent += 1;
    agg.set(key, entry);
  }

  let summaryRows = Array.from(agg.values())
    .map((e) => {
      const total = e.present + e.late + e.absent;
      const attendanceRate = calcAttendancePercent(e.present + e.late, total);
      const standing = attendanceRate >= settings.lowAttendanceThresholdPercent ? 'Satisfactory' : 'Below Threshold';
      return { ...e, total, attendanceRate, standing };
    })
    .sort((a, b) => a.courseCode.localeCompare(b.courseCode) || a.studentNumber.localeCompare(b.studentNumber));

  const lowAttendanceCount = summaryRows.filter((r) => r.standing === 'Below Threshold').length;
  if (reportType === 'low_attendance') {
    summaryRows = summaryRows.filter((r) => r.standing === 'Below Threshold');
  }

  const present = rows.filter((r) => r.status === 'PRESENT').length;
  const late = rows.filter((r) => r.status === 'LATE').length;
  const absent = rows.filter((r) => r.status === 'ABSENT').length;

  return {
    reportType,
    thresholdPercent: settings.lowAttendanceThresholdPercent,
    summaryRows,
    detailedRows,
    totals: {
      totalRecords: rows.length,
      present,
      late,
      absent,
      overallRate: calcAttendancePercent(present + late, present + late + absent),
      lowAttendanceCount,
    },
  };
}

reportsRouter.get('/reports/attendance', async (req: AuthRequest, res) => {
  try {
    const data = await buildReportData(req);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to generate attendance report.') });
  }
});

reportsRouter.get('/reports/export/csv', async (req: AuthRequest, res) => {
  try {
    const data = await buildReportData(req);
    const isDetailed = data.reportType === 'detailed' || data.reportType === 'absentees';
    let lines: string[] = [];

    if (isDetailed) {
      lines.push(
        ['Date', 'Time', 'Course Code', 'Course Title', 'Department', 'Session', 'Student ID', 'Student Name', 'Status', 'Method', 'Correction Reason']
          .map(sanitizeCsvCell)
          .join(',')
      );
      for (const r of data.detailedRows) {
        lines.push(
          [
            r.sessionDate,
            r.startTime,
            r.courseCode,
            r.courseTitle,
            r.departmentCode,
            r.sessionTitle,
            r.studentNumber,
            r.studentName,
            r.status,
            r.method,
            r.correctionReason,
          ]
            .map(sanitizeCsvCell)
            .join(',')
        );
      }
    } else {
      lines.push(
        ['Student ID', 'Student Name', 'Email', 'Department', 'Course Code', 'Course Title', 'Present', 'Late', 'Absent', 'Total Sessions', 'Attendance %', 'Standing']
          .map(sanitizeCsvCell)
          .join(',')
      );
      for (const r of data.summaryRows) {
        lines.push(
          [
            r.studentNumber,
            r.studentName,
            r.email,
            r.departmentCode,
            r.courseCode,
            r.courseTitle,
            r.present,
            r.late,
            r.absent,
            r.total,
            `${r.attendanceRate}%`,
            r.standing,
          ]
            .map(sanitizeCsvCell)
            .join(',')
        );
      }
    }

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${data.reportType}-${stamp}.csv"`);
    res.send(lines.join('\r\n'));
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to export CSV report.') });
  }
});

reportsRouter.get('/reports/export/xlsx', async (req: AuthRequest, res) => {
  try {
    const data = await buildReportData(req);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Quorum Attendance';
    wb.created = new Date();

    const summarySheet = wb.addWorksheet('Summary');
    summarySheet.columns = [
      { header: 'Student ID', key: 'studentNumber', width: 16 },
      { header: 'Student Name', key: 'studentName', width: 24 },
      { header: 'Email', key: 'email', width: 28 },
      { header: 'Department', key: 'departmentCode', width: 12 },
      { header: 'Course Code', key: 'courseCode', width: 14 },
      { header: 'Course Title', key: 'courseTitle', width: 30 },
      { header: 'Present', key: 'present', width: 10 },
      { header: 'Late', key: 'late', width: 10 },
      { header: 'Absent', key: 'absent', width: 10 },
      { header: 'Total Sessions', key: 'total', width: 14 },
      { header: 'Attendance %', key: 'attendanceRate', width: 14 },
      { header: 'Standing', key: 'standing', width: 18 },
    ];
    for (const r of data.summaryRows) {
      summarySheet.addRow(r);
    }
    summarySheet.getRow(1).font = { bold: true };

    const detailedSheet = wb.addWorksheet('Records');
    detailedSheet.columns = [
      { header: 'Date', key: 'sessionDate', width: 14 },
      { header: 'Time', key: 'startTime', width: 10 },
      { header: 'Course', key: 'courseCode', width: 12 },
      { header: 'Session', key: 'sessionTitle', width: 32 },
      { header: 'Student ID', key: 'studentNumber', width: 16 },
      { header: 'Student Name', key: 'studentName', width: 24 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Method', key: 'method', width: 18 },
      { header: 'Correction Reason', key: 'correctionReason', width: 30 },
    ];
    for (const r of data.detailedRows) {
      detailedSheet.addRow(r);
    }
    detailedSheet.getRow(1).font = { bold: true };

    const buf = await wb.xlsx.writeBuffer();
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="attendance-${data.reportType}-${stamp}.xlsx"`
    );
    res.send(Buffer.from(buf));
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to export Excel report.') });
  }
});
