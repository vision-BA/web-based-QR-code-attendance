import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  attendanceRecords,
  attendanceSessions,
  enrollments,
  qrTokens,
  systemSettings,
} from '../db/schema.ts';

export async function getSystemSettings() {
  const [settings] = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.settingKey, 'default'))
    .limit(1);

  if (settings) return settings;

  const [created] = await db
    .insert(systemSettings)
    .values({
      settingKey: 'default',
      institutionName: 'St. Jude University',
      defaultSessionDurationMinutes: 60,
      defaultLateThresholdMinutes: 15,
      defaultQrRefreshSeconds: 30,
      lowAttendanceThresholdPercent: 75,
    })
    .onConflictDoNothing()
    .returning();

  return (
    created ?? {
      id: 0,
      settingKey: 'default',
      institutionName: 'St. Jude University',
      defaultSessionDurationMinutes: 60,
      defaultLateThresholdMinutes: 15,
      defaultQrRefreshSeconds: 30,
      lowAttendanceThresholdPercent: 75,
      updatedByUserId: null,
      updatedAt: new Date(),
    }
  );
}

/**
 * Automatically expires overdue ACTIVE sessions, revokes their active QR tokens,
 * and marks any missing enrolled students as ABSENT inside a transaction.
 */
export async function expireOverdueSessions(): Promise<number> {
  const now = new Date();
  const overdue = await db
    .select()
    .from(attendanceSessions)
    .where(and(eq(attendanceSessions.status, 'ACTIVE'), lte(attendanceSessions.expiresAt, now)));

  for (const session of overdue) {
    await finalizeSessionAttendance(session.id, 'EXPIRED');
  }
  return overdue.length;
}

/**
 * Closes or expires a session atomically: updates status, revokes QR tokens,
 * and auto-inserts ABSENT records for enrolled students without an existing record.
 */
export async function finalizeSessionAttendance(
  sessionId: number,
  targetStatus: 'CLOSED' | 'EXPIRED'
): Promise<{ absentMarked: number }> {
  return await db.transaction(async (tx) => {
    const [session] = await tx
      .select()
      .from(attendanceSessions)
      .where(eq(attendanceSessions.id, sessionId))
      .limit(1);

    if (!session) {
      throw new Error('Attendance session not found.');
    }

    const now = new Date();
    await tx
      .update(attendanceSessions)
      .set({
        status: targetStatus,
        closedAt: now,
        updatedAt: now,
      })
      .where(eq(attendanceSessions.id, sessionId));

    await tx
      .update(qrTokens)
      .set({ isRevoked: true })
      .where(eq(qrTokens.sessionId, sessionId));

    // Fetch enrolled students for the course & semester
    const enrolledStudents = await tx
      .select({ studentId: enrollments.studentId })
      .from(enrollments)
      .where(
        and(
          eq(enrollments.courseId, session.courseId),
          eq(enrollments.semesterId, session.semesterId)
        )
      );

    if (enrolledStudents.length === 0) {
      return { absentMarked: 0 };
    }

    const existingRecords = await tx
      .select({ studentId: attendanceRecords.studentId })
      .from(attendanceRecords)
      .where(eq(attendanceRecords.sessionId, sessionId));

    const recordedSet = new Set(existingRecords.map((r) => r.studentId));
    const missing = enrolledStudents.filter((e) => !recordedSet.has(e.studentId));

    if (missing.length > 0) {
      await tx
        .insert(attendanceRecords)
        .values(
          missing.map((m) => ({
            sessionId,
            studentId: m.studentId,
            status: 'ABSENT' as const,
            method: 'AUTO_ABSENT' as const,
            markedAt: now,
          }))
        )
        .onConflictDoNothing();
    }

    return { absentMarked: missing.length };
  });
}

export function calcAttendancePercent(attended: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((attended / total) * 1000) / 10;
}

export function formatDbError(err: unknown, fallback = 'Database operation failed.'): string {
  console.error('Database error:', err);
  return fallback;
}

export async function getSessionStatusCounts(sessionIds: number[]) {
  if (sessionIds.length === 0) return new Map<number, { present: number; late: number; absent: number }>();
  const rows = await db
    .select({
      sessionId: attendanceRecords.sessionId,
      status: attendanceRecords.status,
      cnt: sql<number>`count(*)::int`,
    })
    .from(attendanceRecords)
    .where(inArray(attendanceRecords.sessionId, sessionIds))
    .groupBy(attendanceRecords.sessionId, attendanceRecords.status);

  const map = new Map<number, { present: number; late: number; absent: number }>();
  for (const r of rows) {
    const entry = map.get(r.sessionId) ?? { present: 0, late: 0, absent: 0 };
    if (r.status === 'PRESENT') entry.present += r.cnt;
    if (r.status === 'LATE') entry.late += r.cnt;
    if (r.status === 'ABSENT') entry.absent += r.cnt;
    map.set(r.sessionId, entry);
  }
  return map;
}
