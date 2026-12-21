import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  attendanceRecords,
  attendanceSessions,
  courses,
  departments,
  enrollments,
  lecturerAssignments,
  lecturers,
  qrTokens,
  semesters,
  students,
  users,
} from '../db/schema.ts';
import { type AuthRequest, requireAuth, requireRole, writeAuditLog } from '../middleware/auth.ts';
import {
  generateQrToken,
  hashQrToken,
  isPgUniqueViolation,
  parsePositiveInt,
} from '../lib/security.ts';
import {
  calcAttendancePercent,
  expireOverdueSessions,
  finalizeSessionAttendance,
  formatDbError,
  getSessionStatusCounts,
  getSystemSettings,
} from './helpers.ts';

export const attendanceRouter = Router();

attendanceRouter.use(requireAuth);

const scanLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many scan attempts. Please wait a moment and try again.' },
});

async function assertLecturerOwnsCourse(lecturerId: number, courseId: number): Promise<boolean> {
  const rows = await db
    .select({ id: lecturerAssignments.id })
    .from(lecturerAssignments)
    .where(
      and(eq(lecturerAssignments.lecturerId, lecturerId), eq(lecturerAssignments.courseId, courseId))
    )
    .limit(1);
  return rows.length > 0;
}

// --- Dashboards ---
attendanceRouter.get('/dashboard/admin', requireRole('ADMIN'), async (_req, res) => {
  try {
    await expireOverdueSessions();
    const settings = await getSystemSettings();

    const [
      [stuCount],
      [lecCount],
      [deptCount],
      [courseCount],
      [sessionCount],
      statusTotals,
      deptRows,
      allCourses,
      allSessions,
      allRecords,
    ] = await Promise.all([
      db.select({ cnt: sql<number>`count(*)::int` }).from(students),
      db.select({ cnt: sql<number>`count(*)::int` }).from(lecturers),
      db.select({ cnt: sql<number>`count(*)::int` }).from(departments),
      db.select({ cnt: sql<number>`count(*)::int` }).from(courses),
      db.select({ cnt: sql<number>`count(*)::int` }).from(attendanceSessions),
      db
        .select({ status: attendanceRecords.status, cnt: sql<number>`count(*)::int` })
        .from(attendanceRecords)
        .groupBy(attendanceRecords.status),
      db.select().from(departments).orderBy(departments.name),
      db.select().from(courses),
      db.select().from(attendanceSessions).orderBy(desc(attendanceSessions.sessionDate)),
      db.select().from(attendanceRecords),
    ]);

    const presentTotal = statusTotals.find((s) => s.status === 'PRESENT')?.cnt ?? 0;
    const lateTotal = statusTotals.find((s) => s.status === 'LATE')?.cnt ?? 0;
    const absentTotal = statusTotals.find((s) => s.status === 'ABSENT')?.cnt ?? 0;
    const grandTotal = presentTotal + lateTotal + absentTotal;
    const overallAttendanceRate = calcAttendancePercent(presentTotal + lateTotal, grandTotal);
    const activeSessionsCount = allSessions.filter((s) => s.status === 'ACTIVE').length;

    const courseDeptMap = new Map(allCourses.map((c) => [c.id, c.departmentId]));
    const sessionCourseMap = new Map(allSessions.map((s) => [s.id, s.courseId]));

    const deptSummaries = deptRows.map((d) => {
      const deptCourses = allCourses.filter((c) => c.departmentId === d.id);
      const deptSessions = allSessions.filter((s) => courseDeptMap.get(s.courseId) === d.id);
      const deptRecords = allRecords.filter(
        (r) => courseDeptMap.get(sessionCourseMap.get(r.sessionId) ?? -1) === d.id
      );
      const p = deptRecords.filter((r) => r.status === 'PRESENT').length;
      const l = deptRecords.filter((r) => r.status === 'LATE').length;
      const a = deptRecords.filter((r) => r.status === 'ABSENT').length;
      return {
        id: d.id,
        code: d.code,
        name: d.name,
        courses: deptCourses.length,
        sessions: deptSessions.length,
        present: p,
        late: l,
        absent: a,
        attendanceRate: calcAttendancePercent(p + l, p + l + a),
      };
    });

    // Attendance trend by session date (last 10 distinct dates)
    const sessionDateMap = new Map(allSessions.map((s) => [s.id, s.sessionDate]));
    const dateAgg = new Map<string, { present: number; late: number; absent: number }>();
    for (const r of allRecords) {
      const dt = sessionDateMap.get(r.sessionId);
      if (!dt) continue;
      const entry = dateAgg.get(dt) ?? { present: 0, late: 0, absent: 0 };
      if (r.status === 'PRESENT') entry.present += 1;
      if (r.status === 'LATE') entry.late += 1;
      if (r.status === 'ABSENT') entry.absent += 1;
      dateAgg.set(dt, entry);
    }

    const trend = Array.from(dateAgg.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-10)
      .map(([date, stats]) => ({
        date,
        present: stats.present,
        late: stats.late,
        absent: stats.absent,
        rate: calcAttendancePercent(stats.present + stats.late, stats.present + stats.late + stats.absent),
      }));

    res.json({
      kpis: {
        totalStudents: stuCount?.cnt ?? 0,
        totalLecturers: lecCount?.cnt ?? 0,
        totalDepartments: deptCount?.cnt ?? 0,
        totalCourses: courseCount?.cnt ?? 0,
        totalSessions: sessionCount?.cnt ?? 0,
        activeSessions: activeSessionsCount,
        overallAttendanceRate,
        presentTotal,
        lateTotal,
        absentTotal,
      },
      thresholdPercent: settings.lowAttendanceThresholdPercent,
      departmentSummaries: deptSummaries,
      trend,
    });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load admin dashboard.') });
  }
});

attendanceRouter.get('/dashboard/lecturer', requireRole('LECTURER', 'ADMIN'), async (req: AuthRequest, res) => {
  try {
    await expireOverdueSessions();
    const user = req.effectiveUser!;
    const settings = await getSystemSettings();

    let courseIds: number[] = [];
    if (user.role === 'LECTURER') {
      if (!user.lecturerId) {
        res.json({ assignedCourses: [], activeSessions: [], recentSessions: [], kpis: { assignedCourses: 0, activeSessions: 0, averageRate: 0, totalEnrolled: 0, present: 0, late: 0, absent: 0 } });
        return;
      }
      const assigns = await db
        .select({ courseId: lecturerAssignments.courseId })
        .from(lecturerAssignments)
        .where(eq(lecturerAssignments.lecturerId, user.lecturerId));
      courseIds = assigns.map((a) => a.courseId);
    } else {
      const allC = await db.select({ id: courses.id }).from(courses);
      courseIds = allC.map((c) => c.id);
    }

    if (courseIds.length === 0) {
      res.json({
        assignedCourses: [],
        activeSessions: [],
        recentSessions: [],
        kpis: { assignedCourses: 0, activeSessions: 0, averageRate: 0, totalEnrolled: 0, present: 0, late: 0, absent: 0 },
      });
      return;
    }

    const courseRows = await db
      .select({
        id: courses.id,
        code: courses.code,
        title: courses.title,
        credits: courses.credits,
        semesterId: courses.semesterId,
        semesterName: semesters.name,
        departmentCode: departments.code,
      })
      .from(courses)
      .innerJoin(semesters, eq(courses.semesterId, semesters.id))
      .innerJoin(departments, eq(courses.departmentId, departments.id))
      .where(inArray(courses.id, courseIds))
      .orderBy(courses.code);

    const enrollCounts = await db
      .select({ courseId: enrollments.courseId, cnt: sql<number>`count(*)::int` })
      .from(enrollments)
      .where(inArray(enrollments.courseId, courseIds))
      .groupBy(enrollments.courseId);
    const eMap = new Map(enrollCounts.map((r) => [r.courseId, r.cnt]));

    const sessRows = await db
      .select()
      .from(attendanceSessions)
      .where(inArray(attendanceSessions.courseId, courseIds))
      .orderBy(desc(attendanceSessions.createdAt));

    const countsMap = await getSessionStatusCounts(sessRows.map((s) => s.id));
    const courseById = new Map(courseRows.map((c) => [c.id, c]));

    let totalP = 0;
    let totalL = 0;
    let totalA = 0;

    const sessionsEnriched = sessRows.map((s) => {
      const c = countsMap.get(s.id) ?? { present: 0, late: 0, absent: 0 };
      totalP += c.present;
      totalL += c.late;
      totalA += c.absent;
      const enrolled = eMap.get(s.courseId) ?? 0;
      const denom = s.status === 'ACTIVE' ? Math.max(enrolled, c.present + c.late + c.absent) : c.present + c.late + c.absent;
      return {
        ...s,
        courseCode: courseById.get(s.courseId)?.code ?? '',
        courseTitle: courseById.get(s.courseId)?.title ?? '',
        enrolledCount: enrolled,
        presentCount: c.present,
        lateCount: c.late,
        absentCount: c.absent,
        attendanceRate: calcAttendancePercent(c.present + c.late, denom),
      };
    });

    const assignedCourses = courseRows.map((c) => {
      const cSess = sessionsEnriched.filter((s) => s.courseId === c.id && s.status !== 'DRAFT');
      const cp = cSess.reduce((acc, s) => acc + s.presentCount, 0);
      const cl = cSess.reduce((acc, s) => acc + s.lateCount, 0);
      const ca = cSess.reduce((acc, s) => acc + s.absentCount, 0);
      return {
        ...c,
        enrolledCount: eMap.get(c.id) ?? 0,
        sessionCount: cSess.length,
        presentCount: cp,
        lateCount: cl,
        absentCount: ca,
        attendanceRate: calcAttendancePercent(cp + cl, cp + cl + ca),
      };
    });

    const totalEnrolled = assignedCourses.reduce((acc, c) => acc + c.enrolledCount, 0);
    res.json({
      kpis: {
        assignedCourses: assignedCourses.length,
        activeSessions: sessionsEnriched.filter((s) => s.status === 'ACTIVE').length,
        averageRate: calcAttendancePercent(totalP + totalL, totalP + totalL + totalA),
        totalEnrolled,
        present: totalP,
        late: totalL,
        absent: totalA,
      },
      defaultSettings: {
        durationMinutes: settings.defaultSessionDurationMinutes,
        lateThresholdMinutes: settings.defaultLateThresholdMinutes,
        qrIntervalSeconds: settings.defaultQrRefreshSeconds,
      },
      assignedCourses,
      activeSessions: sessionsEnriched.filter((s) => s.status === 'ACTIVE'),
      recentSessions: sessionsEnriched.slice(0, 12),
    });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load lecturer dashboard.') });
  }
});

attendanceRouter.get('/dashboard/student', requireRole('STUDENT', 'ADMIN'), async (req: AuthRequest, res) => {
  try {
    await expireOverdueSessions();
    const user = req.effectiveUser!;
    const settings = await getSystemSettings();

    if (!user.studentId) {
      res.json({
        kpis: { enrolledCourses: 0, attendedSessions: 0, missedSessions: 0, overallRate: 0 },
        courses: [],
        activeSessions: [],
        history: [],
        thresholdPercent: settings.lowAttendanceThresholdPercent,
      });
      return;
    }

    const stuEnrolls = await db
      .select({
        courseId: courses.id,
        courseCode: courses.code,
        courseTitle: courses.title,
        credits: courses.credits,
        departmentName: departments.name,
      })
      .from(enrollments)
      .innerJoin(courses, eq(enrollments.courseId, courses.id))
      .innerJoin(departments, eq(courses.departmentId, departments.id))
      .where(eq(enrollments.studentId, user.studentId))
      .orderBy(courses.code);

    const courseIds = stuEnrolls.map((e) => e.courseId);
    if (courseIds.length === 0) {
      res.json({
        kpis: { enrolledCourses: 0, attendedSessions: 0, missedSessions: 0, overallRate: 0 },
        courses: [],
        activeSessions: [],
        history: [],
        thresholdPercent: settings.lowAttendanceThresholdPercent,
      });
      return;
    }

    const relevantSessions = await db
      .select()
      .from(attendanceSessions)
      .where(inArray(attendanceSessions.courseId, courseIds))
      .orderBy(desc(attendanceSessions.sessionDate), desc(attendanceSessions.createdAt));

    const myRecords = await db
      .select()
      .from(attendanceRecords)
      .where(eq(attendanceRecords.studentId, user.studentId));
    const recBySession = new Map(myRecords.map((r) => [r.sessionId, r]));
    const courseById = new Map(stuEnrolls.map((c) => [c.courseId, c]));

    const activeSessions = relevantSessions
      .filter((s) => s.status === 'ACTIVE')
      .map((s) => ({
        id: s.id,
        courseCode: courseById.get(s.courseId)?.courseCode ?? '',
        courseTitle: courseById.get(s.courseId)?.courseTitle ?? '',
        title: s.title,
        venue: s.venue,
        sessionDate: s.sessionDate,
        startTime: s.startTime,
        expiresAt: s.expiresAt,
        alreadyMarked: recBySession.has(s.id),
        markedStatus: recBySession.get(s.id)?.status ?? null,
      }));

    const finalizedSessions = relevantSessions.filter((s) => s.status === 'CLOSED' || s.status === 'EXPIRED');
    const courseStats = stuEnrolls.map((c) => {
      const cSess = finalizedSessions.filter((s) => s.courseId === c.courseId);
      let attended = 0;
      let late = 0;
      let missed = 0;
      for (const s of cSess) {
        const rec = recBySession.get(s.id);
        if (!rec || rec.status === 'ABSENT') missed += 1;
        else if (rec.status === 'LATE') {
          attended += 1;
          late += 1;
        } else attended += 1;
      }
      // Include active session if student already scanned
      const activeMarked = relevantSessions.filter(
        (s) => s.courseId === c.courseId && s.status === 'ACTIVE' && recBySession.has(s.id)
      );
      for (const s of activeMarked) {
        const rec = recBySession.get(s.id)!;
        if (rec.status !== 'ABSENT') attended += 1;
        if (rec.status === 'LATE') late += 1;
      }
      const totalApplicable = cSess.length + activeMarked.length;
      return {
        ...c,
        attendedSessions: attended,
        lateSessions: late,
        missedSessions: missed,
        totalSessions: totalApplicable,
        attendanceRate: calcAttendancePercent(attended, totalApplicable),
      };
    });

    const attendedTotal = courseStats.reduce((a, c) => a + c.attendedSessions, 0);
    const missedTotal = courseStats.reduce((a, c) => a + c.missedSessions, 0);
    const totalAll = attendedTotal + missedTotal;

    const history = relevantSessions
      .filter((s) => recBySession.has(s.id) || s.status === 'CLOSED' || s.status === 'EXPIRED')
      .map((s) => {
        const rec = recBySession.get(s.id);
        return {
          sessionId: s.id,
          courseCode: courseById.get(s.courseId)?.courseCode ?? '',
          courseTitle: courseById.get(s.courseId)?.courseTitle ?? '',
          title: s.title,
          venue: s.venue,
          sessionDate: s.sessionDate,
          startTime: s.startTime,
          status: rec?.status ?? 'ABSENT',
          method: rec?.method ?? 'AUTO_ABSENT',
          markedAt: rec?.markedAt ?? null,
          correctionReason: rec?.correctionReason ?? null,
        };
      });

    res.json({
      kpis: {
        enrolledCourses: stuEnrolls.length,
        attendedSessions: attendedTotal,
        missedSessions: missedTotal,
        overallRate: calcAttendancePercent(attendedTotal, totalAll),
      },
      thresholdPercent: settings.lowAttendanceThresholdPercent,
      courses: courseStats,
      activeSessions,
      history,
    });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load student dashboard.') });
  }
});

attendanceRouter.get('/dashboard/hod', requireRole('HOD', 'ADMIN'), async (req: AuthRequest, res) => {
  try {
    await expireOverdueSessions();
    const user = req.effectiveUser!;
    const settings = await getSystemSettings();
    const deptId =
      user.role === 'HOD' ? user.departmentId : parsePositiveInt(req.query.departmentId) ?? null;

    const deptList = deptId
      ? await db.select().from(departments).where(eq(departments.id, deptId))
      : await db.select().from(departments).orderBy(departments.name);
    const targetDept = deptList[0];
    if (!targetDept) {
      res.status(404).json({ error: 'Assigned department not found.' });
      return;
    }

    const [deptCourses, deptStudents, deptLecturers] = await Promise.all([
      db.select().from(courses).where(eq(courses.departmentId, targetDept.id)).orderBy(courses.code),
      db
        .select({
          id: students.id,
          studentNumber: students.studentNumber,
          fullName: users.fullName,
          email: users.email,
          program: students.program,
          yearOfStudy: students.yearOfStudy,
        })
        .from(students)
        .innerJoin(users, eq(students.userId, users.id))
        .where(eq(students.departmentId, targetDept.id)),
      db.select({ id: lecturers.id }).from(lecturers).where(eq(lecturers.departmentId, targetDept.id)),
    ]);

    const courseIds = deptCourses.map((c) => c.id);
    const sessRows =
      courseIds.length > 0
        ? await db
            .select()
            .from(attendanceSessions)
            .where(inArray(attendanceSessions.courseId, courseIds))
            .orderBy(attendanceSessions.sessionDate)
        : [];
    const sessIds = sessRows.map((s) => s.id);
    const recRows =
      sessIds.length > 0
        ? await db.select().from(attendanceRecords).where(inArray(attendanceRecords.sessionId, sessIds))
        : [];

    const courseComparisons = deptCourses.map((c) => {
      const cSessIds = new Set(sessRows.filter((s) => s.courseId === c.id).map((s) => s.id));
      const cRecs = recRows.filter((r) => cSessIds.has(r.sessionId));
      const p = cRecs.filter((r) => r.status === 'PRESENT').length;
      const l = cRecs.filter((r) => r.status === 'LATE').length;
      const a = cRecs.filter((r) => r.status === 'ABSENT').length;
      return {
        id: c.id,
        code: c.code,
        title: c.title,
        sessions: cSessIds.size,
        present: p,
        late: l,
        absent: a,
        attendanceRate: calcAttendancePercent(p + l, p + l + a),
      };
    });

    const studentStanding = deptStudents.map((st) => {
      const stRecs = recRows.filter((r) => r.studentId === st.id);
      const attended = stRecs.filter((r) => r.status === 'PRESENT' || r.status === 'LATE').length;
      const absent = stRecs.filter((r) => r.status === 'ABSENT').length;
      const rate = calcAttendancePercent(attended, attended + absent);
      return { ...st, attended, absent, total: attended + absent, attendanceRate: rate };
    });

    const lowAttendanceStudents = studentStanding
      .filter((s) => s.total > 0 && s.attendanceRate < settings.lowAttendanceThresholdPercent)
      .sort((a, b) => a.attendanceRate - b.attendanceRate);

    const pAll = recRows.filter((r) => r.status === 'PRESENT').length;
    const lAll = recRows.filter((r) => r.status === 'LATE').length;
    const aAll = recRows.filter((r) => r.status === 'ABSENT').length;

    // Trend by date
    const dateMap = new Map(sessRows.map((s) => [s.id, s.sessionDate]));
    const trendAgg = new Map<string, { present: number; late: number; absent: number }>();
    for (const r of recRows) {
      const dt = dateMap.get(r.sessionId);
      if (!dt) continue;
      const e = trendAgg.get(dt) ?? { present: 0, late: 0, absent: 0 };
      if (r.status === 'PRESENT') e.present += 1;
      if (r.status === 'LATE') e.late += 1;
      if (r.status === 'ABSENT') e.absent += 1;
      trendAgg.set(dt, e);
    }
    const trend = Array.from(trendAgg.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-10)
      .map(([date, st]) => ({
        date,
        present: st.present,
        late: st.late,
        absent: st.absent,
        rate: calcAttendancePercent(st.present + st.late, st.present + st.late + st.absent),
      }));

    res.json({
      department: targetDept,
      thresholdPercent: settings.lowAttendanceThresholdPercent,
      kpis: {
        totalStudents: deptStudents.length,
        totalCourses: deptCourses.length,
        totalLecturers: deptLecturers.length,
        totalSessions: sessRows.length,
        departmentRate: calcAttendancePercent(pAll + lAll, pAll + lAll + aAll),
        lowAttendanceCount: lowAttendanceStudents.length,
      },
      courseComparisons,
      lowAttendanceStudents,
      trend,
    });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load HOD dashboard.') });
  }
});

// --- Attendance Sessions CRUD & Lifecycle ---
attendanceRouter.get('/sessions', async (req: AuthRequest, res) => {
  try {
    await expireOverdueSessions();
    const user = req.effectiveUser!;
    const statusFilter = String(req.query.status ?? '').trim().toUpperCase();
    const courseFilter = parsePositiveInt(req.query.courseId);

    let allowedCourseIds: number[] | null = null;
    if (user.role === 'LECTURER') {
      if (!user.lecturerId) {
        res.json({ sessions: [] });
        return;
      }
      const assigns = await db
        .select({ courseId: lecturerAssignments.courseId })
        .from(lecturerAssignments)
        .where(eq(lecturerAssignments.lecturerId, user.lecturerId));
      allowedCourseIds = assigns.map((a) => a.courseId);
      if (allowedCourseIds.length === 0) {
        res.json({ sessions: [] });
        return;
      }
    } else if (user.role === 'HOD' && user.departmentId) {
      const dc = await db
        .select({ id: courses.id })
        .from(courses)
        .where(eq(courses.departmentId, user.departmentId));
      allowedCourseIds = dc.map((c) => c.id);
      if (allowedCourseIds.length === 0) {
        res.json({ sessions: [] });
        return;
      }
    } else if (user.role === 'STUDENT') {
      if (!user.studentId) {
        res.json({ sessions: [] });
        return;
      }
      const enr = await db
        .select({ courseId: enrollments.courseId })
        .from(enrollments)
        .where(eq(enrollments.studentId, user.studentId));
      allowedCourseIds = enr.map((e) => e.courseId);
      if (allowedCourseIds.length === 0) {
        res.json({ sessions: [] });
        return;
      }
    }

    const conditions = [];
    if (allowedCourseIds) conditions.push(inArray(attendanceSessions.courseId, allowedCourseIds));
    if (courseFilter) conditions.push(eq(attendanceSessions.courseId, courseFilter));
    if (['DRAFT', 'ACTIVE', 'CLOSED', 'EXPIRED'].includes(statusFilter)) {
      conditions.push(eq(attendanceSessions.status, statusFilter as 'DRAFT' | 'ACTIVE' | 'CLOSED' | 'EXPIRED'));
    }

    const rows = await db
      .select({
        id: attendanceSessions.id,
        courseId: attendanceSessions.courseId,
        courseCode: courses.code,
        courseTitle: courses.title,
        departmentCode: departments.code,
        lecturerId: attendanceSessions.lecturerId,
        lecturerName: users.fullName,
        semesterId: attendanceSessions.semesterId,
        title: attendanceSessions.title,
        venue: attendanceSessions.venue,
        sessionDate: attendanceSessions.sessionDate,
        startTime: attendanceSessions.startTime,
        durationMinutes: attendanceSessions.durationMinutes,
        lateThresholdMinutes: attendanceSessions.lateThresholdMinutes,
        qrIntervalSeconds: attendanceSessions.qrIntervalSeconds,
        status: attendanceSessions.status,
        startedAt: attendanceSessions.startedAt,
        expiresAt: attendanceSessions.expiresAt,
        closedAt: attendanceSessions.closedAt,
        createdAt: attendanceSessions.createdAt,
      })
      .from(attendanceSessions)
      .innerJoin(courses, eq(attendanceSessions.courseId, courses.id))
      .innerJoin(departments, eq(courses.departmentId, departments.id))
      .innerJoin(lecturers, eq(attendanceSessions.lecturerId, lecturers.id))
      .innerJoin(users, eq(lecturers.userId, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(attendanceSessions.createdAt));

    const countsMap = await getSessionStatusCounts(rows.map((r) => r.id));
    const enrollCounts = await db
      .select({ courseId: enrollments.courseId, cnt: sql<number>`count(*)::int` })
      .from(enrollments)
      .groupBy(enrollments.courseId);
    const eMap = new Map(enrollCounts.map((r) => [r.courseId, r.cnt]));

    res.json({
      sessions: rows.map((r) => {
        const c = countsMap.get(r.id) ?? { present: 0, late: 0, absent: 0 };
        const enrolled = eMap.get(r.courseId) ?? 0;
        return {
          ...r,
          enrolledCount: enrolled,
          presentCount: c.present,
          lateCount: c.late,
          absentCount: c.absent,
          attendanceRate: calcAttendancePercent(
            c.present + c.late,
            r.status === 'ACTIVE' ? Math.max(enrolled, c.present + c.late + c.absent) : c.present + c.late + c.absent
          ),
        };
      }),
    });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load sessions.') });
  }
});

const createSessionSchema = z.object({
  courseId: z.number().int().positive(),
  title: z.string().trim().min(2).max(160),
  venue: z.string().trim().min(2).max(120).default('Main Lecture Hall'),
  sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  durationMinutes: z.number().int().min(10).max(240).optional(),
  lateThresholdMinutes: z.number().int().min(0).max(120).optional(),
  qrIntervalSeconds: z.number().int().min(10).max(120).optional(),
  activateImmediately: z.boolean().optional().default(true),
});

attendanceRouter.post('/sessions', requireRole('LECTURER', 'ADMIN'), async (req: AuthRequest, res) => {
  const parsed = createSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid session configuration.' });
    return;
  }

  try {
    const user = req.effectiveUser!;
    const settings = await getSystemSettings();
    const [course] = await db
      .select()
      .from(courses)
      .where(eq(courses.id, parsed.data.courseId))
      .limit(1);
    if (!course) {
      res.status(404).json({ error: 'Selected course does not exist.' });
      return;
    }

    let lecturerId: number;
    if (user.role === 'LECTURER') {
      if (!user.lecturerId) {
        res.status(403).json({ error: 'No lecturer profile is linked to this account.' });
        return;
      }
      const owns = await assertLecturerOwnsCourse(user.lecturerId, course.id);
      if (!owns) {
        res.status(403).json({ error: 'You can only create attendance sessions for assigned courses.' });
        return;
      }
      lecturerId = user.lecturerId;
    } else {
      const [assign] = await db
        .select()
        .from(lecturerAssignments)
        .where(eq(lecturerAssignments.courseId, course.id))
        .limit(1);
      if (!assign) {
        res.status(400).json({ error: 'Assign a lecturer to this course before creating a session.' });
        return;
      }
      lecturerId = assign.lecturerId;
    }

    const duration = parsed.data.durationMinutes ?? settings.defaultSessionDurationMinutes;
    const lateThreshold = parsed.data.lateThresholdMinutes ?? settings.defaultLateThresholdMinutes;
    const qrInterval = parsed.data.qrIntervalSeconds ?? settings.defaultQrRefreshSeconds;
    const now = new Date();
    const isActive = parsed.data.activateImmediately;

    const [created] = await db
      .insert(attendanceSessions)
      .values({
        courseId: course.id,
        lecturerId,
        semesterId: course.semesterId,
        title: parsed.data.title,
        venue: parsed.data.venue,
        sessionDate: parsed.data.sessionDate,
        startTime: parsed.data.startTime,
        durationMinutes: duration,
        lateThresholdMinutes: lateThreshold,
        qrIntervalSeconds: qrInterval,
        status: isActive ? 'ACTIVE' : 'DRAFT',
        startedAt: isActive ? now : null,
        expiresAt: isActive ? new Date(now.getTime() + duration * 60 * 1000) : null,
      })
      .returning();

    if (isActive) {
      const qr = generateQrToken();
      await db.insert(qrTokens).values({
        sessionId: created!.id,
        tokenHash: qr.tokenHash,
        tokenPrefix: qr.tokenPrefix,
        issuedAt: now,
        expiresAt: new Date(now.getTime() + qrInterval * 1000),
        isRevoked: false,
      });
    }

    await writeAuditLog({
      req,
      action: 'SESSION_CREATED',
      entityType: 'ATTENDANCE_SESSION',
      entityId: created!.id,
      newValue: { courseCode: course.code, title: created!.title, status: created!.status },
    });

    res.status(201).json({ session: created });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to create attendance session.') });
  }
});

attendanceRouter.get('/sessions/:id', requireRole('LECTURER', 'ADMIN', 'HOD'), async (req: AuthRequest, res) => {
  const sessionId = parsePositiveInt(req.params.id);
  if (!sessionId) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  try {
    await expireOverdueSessions();
    const [session] = await db
      .select({
        id: attendanceSessions.id,
        courseId: attendanceSessions.courseId,
        courseCode: courses.code,
        courseTitle: courses.title,
        departmentId: courses.departmentId,
        departmentCode: departments.code,
        lecturerId: attendanceSessions.lecturerId,
        lecturerName: users.fullName,
        semesterId: attendanceSessions.semesterId,
        title: attendanceSessions.title,
        venue: attendanceSessions.venue,
        sessionDate: attendanceSessions.sessionDate,
        startTime: attendanceSessions.startTime,
        durationMinutes: attendanceSessions.durationMinutes,
        lateThresholdMinutes: attendanceSessions.lateThresholdMinutes,
        qrIntervalSeconds: attendanceSessions.qrIntervalSeconds,
        status: attendanceSessions.status,
        startedAt: attendanceSessions.startedAt,
        expiresAt: attendanceSessions.expiresAt,
        closedAt: attendanceSessions.closedAt,
      })
      .from(attendanceSessions)
      .innerJoin(courses, eq(attendanceSessions.courseId, courses.id))
      .innerJoin(departments, eq(courses.departmentId, departments.id))
      .innerJoin(lecturers, eq(attendanceSessions.lecturerId, lecturers.id))
      .innerJoin(users, eq(lecturers.userId, users.id))
      .where(eq(attendanceSessions.id, sessionId))
      .limit(1);

    if (!session) {
      res.status(404).json({ error: 'Attendance session not found.' });
      return;
    }

    const user = req.effectiveUser!;
    if (user.role === 'LECTURER' && user.lecturerId !== session.lecturerId) {
      const owns = await assertLecturerOwnsCourse(user.lecturerId ?? -1, session.courseId);
      if (!owns) {
        res.status(403).json({ error: 'Access denied to this session.' });
        return;
      }
    }
    if (user.role === 'HOD' && user.departmentId && session.departmentId !== user.departmentId) {
      res.status(403).json({ error: 'Access denied to sessions outside your department.' });
      return;
    }

    const enrolled = await db
      .select({
        studentId: students.id,
        studentNumber: students.studentNumber,
        fullName: users.fullName,
        email: users.email,
      })
      .from(enrollments)
      .innerJoin(students, eq(enrollments.studentId, students.id))
      .innerJoin(users, eq(students.userId, users.id))
      .where(
        and(
          eq(enrollments.courseId, session.courseId),
          eq(enrollments.semesterId, session.semesterId)
        )
      )
      .orderBy(students.studentNumber);

    const records = await db
      .select()
      .from(attendanceRecords)
      .where(eq(attendanceRecords.sessionId, session.id));
    const recMap = new Map(records.map((r) => [r.studentId, r]));

    const roster = enrolled.map((st) => {
      const rec = recMap.get(st.studentId);
      return {
        studentId: st.studentId,
        studentNumber: st.studentNumber,
        fullName: st.fullName,
        email: st.email,
        recordId: rec?.id ?? null,
        status: rec?.status ?? (session.status === 'ACTIVE' || session.status === 'DRAFT' ? 'PENDING' : 'ABSENT'),
        method: rec?.method ?? null,
        markedAt: rec?.markedAt ?? null,
        correctionReason: rec?.correctionReason ?? null,
      };
    });

    const presentCount = roster.filter((r) => r.status === 'PRESENT').length;
    const lateCount = roster.filter((r) => r.status === 'LATE').length;
    const absentCount = roster.filter((r) => r.status === 'ABSENT').length;
    const pendingCount = roster.filter((r) => r.status === 'PENDING').length;

    res.json({
      session,
      summary: {
        enrolledCount: roster.length,
        presentCount,
        lateCount,
        absentCount,
        pendingCount,
        attendanceRate: calcAttendancePercent(presentCount + lateCount, roster.length),
      },
      roster,
    });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load session details.') });
  }
});

attendanceRouter.post('/sessions/:id/activate', requireRole('LECTURER', 'ADMIN'), async (req: AuthRequest, res) => {
  const sessionId = parsePositiveInt(req.params.id);
  if (!sessionId) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  try {
    const [session] = await db
      .select()
      .from(attendanceSessions)
      .where(eq(attendanceSessions.id, sessionId))
      .limit(1);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    const user = req.effectiveUser!;
    if (user.role === 'LECTURER' && !(await assertLecturerOwnsCourse(user.lecturerId ?? -1, session.courseId))) {
      res.status(403).json({ error: 'You are not assigned to this course.' });
      return;
    }
    if (session.status === 'CLOSED' || session.status === 'EXPIRED') {
      res.status(400).json({ error: 'Closed or expired sessions cannot be reactivated.' });
      return;
    }
    const now = new Date();
    const expiresAt = new Date(now.getTime() + session.durationMinutes * 60 * 1000);
    const [updated] = await db
      .update(attendanceSessions)
      .set({ status: 'ACTIVE', startedAt: now, expiresAt, updatedAt: now })
      .where(eq(attendanceSessions.id, sessionId))
      .returning();

    await writeAuditLog({
      req,
      action: 'SESSION_ACTIVATED',
      entityType: 'ATTENDANCE_SESSION',
      entityId: sessionId,
      newValue: { status: 'ACTIVE', expiresAt },
    });

    res.json({ session: updated });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to activate session.') });
  }
});

attendanceRouter.post('/sessions/:id/close', requireRole('LECTURER', 'ADMIN'), async (req: AuthRequest, res) => {
  const sessionId = parsePositiveInt(req.params.id);
  if (!sessionId) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  try {
    const [session] = await db
      .select()
      .from(attendanceSessions)
      .where(eq(attendanceSessions.id, sessionId))
      .limit(1);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    const user = req.effectiveUser!;
    if (user.role === 'LECTURER' && !(await assertLecturerOwnsCourse(user.lecturerId ?? -1, session.courseId))) {
      res.status(403).json({ error: 'You are not assigned to this course.' });
      return;
    }
    if (session.status === 'CLOSED') {
      res.status(400).json({ error: 'Session is already closed.' });
      return;
    }

    const result = await finalizeSessionAttendance(sessionId, 'CLOSED');
    await writeAuditLog({
      req,
      action: 'SESSION_CLOSED',
      entityType: 'ATTENDANCE_SESSION',
      entityId: sessionId,
      previousValue: { status: session.status },
      newValue: { status: 'CLOSED', autoAbsentMarked: result.absentMarked },
      reason: 'Lecturer closed attendance session; unrecorded students marked absent',
    });

    res.json({ closed: true, absentMarked: result.absentMarked });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to close session.') });
  }
});

// --- Dynamic QR Code Generation & Rotation ---
attendanceRouter.get('/sessions/:id/qr', requireRole('LECTURER', 'ADMIN'), async (req: AuthRequest, res) => {
  const sessionId = parsePositiveInt(req.params.id);
  if (!sessionId) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  try {
    await expireOverdueSessions();
    const [session] = await db
      .select({
        id: attendanceSessions.id,
        courseId: attendanceSessions.courseId,
        courseCode: courses.code,
        courseTitle: courses.title,
        title: attendanceSessions.title,
        venue: attendanceSessions.venue,
        status: attendanceSessions.status,
        qrIntervalSeconds: attendanceSessions.qrIntervalSeconds,
        expiresAt: attendanceSessions.expiresAt,
        semesterId: attendanceSessions.semesterId,
      })
      .from(attendanceSessions)
      .innerJoin(courses, eq(attendanceSessions.courseId, courses.id))
      .where(eq(attendanceSessions.id, sessionId))
      .limit(1);

    if (!session) {
      res.status(404).json({ error: 'Attendance session not found.' });
      return;
    }

    const user = req.effectiveUser!;
    if (user.role === 'LECTURER' && !(await assertLecturerOwnsCourse(user.lecturerId ?? -1, session.courseId))) {
      res.status(403).json({ error: 'You can only display QR codes for your assigned courses.' });
      return;
    }

    if (session.status !== 'ACTIVE') {
      res.status(400).json({ error: `Session is ${session.status.toLowerCase()}. QR code is inactive.` });
      return;
    }

    const now = new Date();
    // Revoke expired tokens & issue fresh CSPRNG token on each refresh
    await db
      .update(qrTokens)
      .set({ isRevoked: true })
      .where(and(eq(qrTokens.sessionId, session.id), eq(qrTokens.isRevoked, false)));

    const { rawToken, tokenHash, tokenPrefix } = generateQrToken();
    const tokenExpiresAt = new Date(now.getTime() + session.qrIntervalSeconds * 1000);
    // Cap token expiration to session expiration
    const effectiveExpiresAt =
      session.expiresAt && tokenExpiresAt > session.expiresAt ? session.expiresAt : tokenExpiresAt;

    await db.insert(qrTokens).values({
      sessionId: session.id,
      tokenHash,
      tokenPrefix,
      issuedAt: now,
      expiresAt: effectiveExpiresAt,
      isRevoked: false,
    });

    // Payload contains ONLY the temporary opaque token — zero student data or permanent secrets
    const qrPayload = `quorum://attend?s=${session.id}&t=${rawToken}`;
    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 340,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });

    const [enrollCount] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(enrollments)
      .where(
        and(eq(enrollments.courseId, session.courseId), eq(enrollments.semesterId, session.semesterId))
      );
    const [regCount] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(attendanceRecords)
      .where(eq(attendanceRecords.sessionId, session.id));

    const remainingSeconds = Math.max(0, Math.floor((effectiveExpiresAt.getTime() - now.getTime()) / 1000));

    res.json({
      sessionId: session.id,
      courseCode: session.courseCode,
      courseTitle: session.courseTitle,
      title: session.title,
      venue: session.venue,
      status: session.status,
      qrDataUrl,
      // Provide raw token only in lecturer's authorized view so student scanner can also test securely via paste
      tokenPreview: tokenPrefix,
      qrPayload,
      expiresAt: effectiveExpiresAt.toISOString(),
      remainingSeconds,
      intervalSeconds: session.qrIntervalSeconds,
      sessionExpiresAt: session.expiresAt?.toISOString() ?? null,
      registeredCount: regCount?.cnt ?? 0,
      enrolledCount: enrollCount?.cnt ?? 0,
    });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to generate dynamic QR code.') });
  }
});

// --- Student QR Scanning & Attendance Registration ---
const scanSchema = z.object({
  qrPayload: z.string().trim().min(6).max(500),
});

attendanceRouter.post('/attendance/scan', scanLimiter, requireRole('STUDENT'), async (req: AuthRequest, res) => {
  const parsed = scanSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_TOKEN', error: 'Invalid QR code payload format.' });
    return;
  }

  const user = req.effectiveUser!;
  if (!user.studentId) {
    res.status(403).json({
      code: 'NO_STUDENT_PROFILE',
      error: 'No student enrollment record is linked to your account.',
    });
    return;
  }

  // Extract token `t` from either quorum://attend?s=...&t=... URL or raw token string
  let rawToken = parsed.data.qrPayload.trim();
  if (rawToken.includes('t=')) {
    try {
      const normalized = rawToken.replace('quorum://attend', 'https://quorum.local/attend');
      const u = new URL(normalized);
      const tParam = u.searchParams.get('t');
      if (tParam) rawToken = tParam.trim();
    } catch {
      const match = rawToken.match(/[?&]t=([^&]+)/);
      if (match?.[1]) rawToken = decodeURIComponent(match[1]);
    }
  }

  try {
    await expireOverdueSessions();
    const tokenHash = hashQrToken(rawToken);
    const [tokenRow] = await db
      .select()
      .from(qrTokens)
      .where(eq(qrTokens.tokenHash, tokenHash))
      .limit(1);

    if (!tokenRow) {
      res.status(400).json({
        code: 'INVALID_TOKEN',
        error: 'Invalid QR code. Please scan the current code displayed by your lecturer.',
      });
      return;
    }

    const [session] = await db
      .select({
        id: attendanceSessions.id,
        courseId: attendanceSessions.courseId,
        courseCode: courses.code,
        courseTitle: courses.title,
        semesterId: attendanceSessions.semesterId,
        title: attendanceSessions.title,
        venue: attendanceSessions.venue,
        status: attendanceSessions.status,
        startedAt: attendanceSessions.startedAt,
        lateThresholdMinutes: attendanceSessions.lateThresholdMinutes,
      })
      .from(attendanceSessions)
      .innerJoin(courses, eq(attendanceSessions.courseId, courses.id))
      .where(eq(attendanceSessions.id, tokenRow.sessionId))
      .limit(1);

    if (!session || session.status !== 'ACTIVE') {
      res.status(400).json({
        code: 'SESSION_CLOSED',
        error: 'This attendance session has already been closed or expired.',
      });
      return;
    }

    const now = new Date();
    if (tokenRow.isRevoked || tokenRow.expiresAt <= now) {
      res.status(400).json({
        code: 'EXPIRED_TOKEN',
        error: 'This QR code has expired. Please scan the refreshed QR code on the lecture screen.',
      });
      return;
    }

    // Check student enrollment in the course & semester
    const [enrollment] = await db
      .select()
      .from(enrollments)
      .where(
        and(
          eq(enrollments.studentId, user.studentId),
          eq(enrollments.courseId, session.courseId),
          eq(enrollments.semesterId, session.semesterId)
        )
      )
      .limit(1);

    if (!enrollment) {
      res.status(403).json({
        code: 'NOT_ENROLLED',
        error: `You are not enrolled in ${session.courseCode} (${session.courseTitle}).`,
      });
      return;
    }

    // Determine PRESENT vs LATE
    let status: 'PRESENT' | 'LATE' = 'PRESENT';
    if (session.startedAt && session.lateThresholdMinutes >= 0) {
      const lateAfter = new Date(session.startedAt.getTime() + session.lateThresholdMinutes * 60 * 1000);
      if (now > lateAfter) status = 'LATE';
    }

    // Attempt insert with DB-level unique constraint duplicate prevention
    try {
      const [record] = await db
        .insert(attendanceRecords)
        .values({
          sessionId: session.id,
          studentId: user.studentId,
          status,
          method: 'QR_SCAN',
          qrTokenId: tokenRow.id,
          markedAt: now,
        })
        .returning();

      res.status(201).json({
        success: true,
        status,
        message: `Attendance recorded as ${status === 'LATE' ? 'Late' : 'Present'} for ${session.courseCode}.`,
        record: {
          id: record!.id,
          courseCode: session.courseCode,
          courseTitle: session.courseTitle,
          sessionTitle: session.title,
          venue: session.venue,
          status: record!.status,
          markedAt: record!.markedAt,
        },
      });
    } catch (insertErr) {
      if (isPgUniqueViolation(insertErr)) {
        res.status(409).json({
          code: 'DUPLICATE_ATTENDANCE',
          error: `You have already registered attendance for ${session.courseCode} — ${session.title}.`,
        });
        return;
      }
      throw insertErr;
    }
  } catch (err) {
    res.status(500).json({
      code: 'SERVER_ERROR',
      error: formatDbError(err, 'Server failed to record attendance. Please try again.'),
    });
  }
});

// --- Authorized Attendance Record Correction & Manual Fallback ---
const correctionSchema = z.object({
  status: z.enum(['PRESENT', 'LATE', 'ABSENT']),
  reason: z.string().trim().min(5, 'A clear reason (at least 5 characters) is required for audit logs.').max(300),
});

attendanceRouter.patch(
  '/attendance/:recordId/correct',
  requireRole('LECTURER', 'ADMIN'),
  async (req: AuthRequest, res) => {
    const recordId = parsePositiveInt(req.params.recordId);
    if (!recordId) {
      res.status(400).json({ error: 'Invalid attendance record ID.' });
      return;
    }
    const parsed = correctionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid correction payload.' });
      return;
    }
    try {
      const [existing] = await db
        .select()
        .from(attendanceRecords)
        .where(eq(attendanceRecords.id, recordId))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Attendance record not found.' });
        return;
      }
      const [session] = await db
        .select()
        .from(attendanceSessions)
        .where(eq(attendanceSessions.id, existing.sessionId))
        .limit(1);
      const user = req.effectiveUser!;
      if (
        user.role === 'LECTURER' &&
        (!session || !(await assertLecturerOwnsCourse(user.lecturerId ?? -1, session.courseId)))
      ) {
        res.status(403).json({ error: 'You are not authorized to modify records for this course.' });
        return;
      }

      const [updated] = await db
        .update(attendanceRecords)
        .set({
          status: parsed.data.status,
          method: 'MANUAL_CORRECTION',
          correctedByUserId: user.id,
          correctionReason: parsed.data.reason,
          updatedAt: new Date(),
        })
        .where(eq(attendanceRecords.id, recordId))
        .returning();

      await writeAuditLog({
        req,
        action: 'ATTENDANCE_CORRECTED',
        entityType: 'ATTENDANCE_RECORD',
        entityId: recordId,
        previousValue: { status: existing.status, method: existing.method },
        newValue: { status: updated!.status, method: updated!.method, sessionId: existing.sessionId, studentId: existing.studentId },
        reason: parsed.data.reason,
      });

      res.json({ record: updated });
    } catch (err) {
      res.status(500).json({ error: formatDbError(err, 'Failed to correct attendance record.') });
    }
  }
);

const manualMarkSchema = z.object({
  studentId: z.number().int().positive(),
  status: z.enum(['PRESENT', 'LATE', 'ABSENT']),
  reason: z.string().trim().min(5, 'A reason is required for manual attendance entry.').max(300),
});

attendanceRouter.post(
  '/sessions/:id/manual-mark',
  requireRole('LECTURER', 'ADMIN'),
  async (req: AuthRequest, res) => {
    const sessionId = parsePositiveInt(req.params.id);
    if (!sessionId) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }
    const parsed = manualMarkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid manual attendance payload.' });
      return;
    }
    try {
      const [session] = await db
        .select()
        .from(attendanceSessions)
        .where(eq(attendanceSessions.id, sessionId))
        .limit(1);
      if (!session) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      const user = req.effectiveUser!;
      if (user.role === 'LECTURER' && !(await assertLecturerOwnsCourse(user.lecturerId ?? -1, session.courseId))) {
        res.status(403).json({ error: 'You are not assigned to this course.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(attendanceRecords)
        .where(
          and(eq(attendanceRecords.sessionId, sessionId), eq(attendanceRecords.studentId, parsed.data.studentId))
        )
        .limit(1);

      const now = new Date();
      const [saved] = await db
        .insert(attendanceRecords)
        .values({
          sessionId,
          studentId: parsed.data.studentId,
          status: parsed.data.status,
          method: 'MANUAL_CORRECTION',
          markedAt: now,
          correctedByUserId: user.id,
          correctionReason: parsed.data.reason,
        })
        .onConflictDoUpdate({
          target: [attendanceRecords.sessionId, attendanceRecords.studentId],
          set: {
            status: parsed.data.status,
            method: 'MANUAL_CORRECTION',
            correctedByUserId: user.id,
            correctionReason: parsed.data.reason,
            updatedAt: now,
          },
        })
        .returning();

      await writeAuditLog({
        req,
        action: existing ? 'ATTENDANCE_CORRECTED' : 'ATTENDANCE_MANUALLY_RECORDED',
        entityType: 'ATTENDANCE_RECORD',
        entityId: saved!.id,
        previousValue: existing ? { status: existing.status } : null,
        newValue: { status: saved!.status, sessionId, studentId: parsed.data.studentId },
        reason: parsed.data.reason,
      });

      res.json({ record: saved });
    } catch (err) {
      res.status(500).json({ error: formatDbError(err, 'Failed to manually record attendance.') });
    }
  }
);
