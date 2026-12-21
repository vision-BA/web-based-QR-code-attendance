import type { NextFunction, Request, Response } from 'express';
import { eq, sql } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { auditLogs, lecturers, students, users } from '../db/schema.ts';
import { ensureDatabaseSeeded } from '../db/seed.ts';
import { parsePositiveInt } from '../lib/security.ts';

export type UserRole = 'ADMIN' | 'LECTURER' | 'STUDENT' | 'HOD';

export interface ResolvedUser {
  id: number;
  uid: string | null;
  email: string;
  fullName: string;
  phone: string | null;
  role: UserRole;
  departmentId: number | null;
  isActive: boolean;
  avatarUrl: string | null;
  studentId: number | null;
  studentNumber: string | null;
  lecturerId: number | null;
  staffNumber: string | null;
}

export interface AuthRequest extends Request {
  actualUser?: ResolvedUser;
  effectiveUser?: ResolvedUser;
  isPreviewMode?: boolean;
}

const BOOTSTRAP_ADMIN_EMAIL = 'isiahmafeelingz@gmail.com';

async function loadResolvedUserById(userId: number): Promise<ResolvedUser | null> {
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!u) return null;

  let studentId: number | null = null;
  let studentNumber: string | null = null;
  let lecturerId: number | null = null;
  let staffNumber: string | null = null;

  if (u.role === 'STUDENT') {
    const [st] = await db.select().from(students).where(eq(students.userId, u.id)).limit(1);
    if (st) {
      studentId = st.id;
      studentNumber = st.studentNumber;
    }
  } else if (u.role === 'LECTURER') {
    const [lec] = await db.select().from(lecturers).where(eq(lecturers.userId, u.id)).limit(1);
    if (lec) {
      lecturerId = lec.id;
      staffNumber = lec.staffNumber;
    }
  }

  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    fullName: u.fullName,
    phone: u.phone,
    role: u.role,
    departmentId: u.departmentId,
    isActive: u.isActive,
    avatarUrl: u.avatarUrl,
    studentId,
    studentNumber,
    lecturerId,
    staffNumber,
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is empty.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email ?? '').toLowerCase().trim();
    if (!email) {
      res.status(401).json({ error: 'Verified account email is required.' });
      return;
    }

    // Ensure initial database seed exists on first authenticated access
    await ensureDatabaseSeeded();

    // Try finding by Firebase UID first, then by email (to link pre-registered accounts)
    let existing = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);
    if (existing.length === 0) {
      existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
    }

    let userRecordId: number;
    if (existing.length > 0) {
      const target = existing[0]!;
      await db
        .update(users)
        .set({
          uid: decoded.uid,
          avatarUrl: decoded.picture ?? target.avatarUrl,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, target.id));
      userRecordId = target.id;
    } else {
      // Check if any admin exists yet; if none or matches bootstrap email, assign ADMIN
      const adminCount = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .where(eq(users.role, 'ADMIN'));
      const assignedRole: UserRole =
        email === BOOTSTRAP_ADMIN_EMAIL || (adminCount[0]?.count ?? 0) === 0 ? 'ADMIN' : 'STUDENT';

      const inserted = await db
        .insert(users)
        .values({
          uid: decoded.uid,
          email,
          fullName: decoded.name || email.split('@')[0] || 'University User',
          role: assignedRole,
          isActive: true,
          avatarUrl: decoded.picture ?? null,
          lastLoginAt: new Date(),
        })
        .onConflictDoUpdate({
          target: users.email,
          set: {
            uid: decoded.uid,
            lastLoginAt: new Date(),
            updatedAt: new Date(),
          },
        })
        .returning();
      userRecordId = inserted[0]!.id;
    }

    const actualUser = await loadResolvedUserById(userRecordId);
    if (!actualUser) {
      res.status(401).json({ error: 'Unable to resolve user account.' });
      return;
    }

    if (!actualUser.isActive) {
      res.status(403).json({
        error: 'Your account has been deactivated. Contact the system administrator.',
      });
      return;
    }

    req.actualUser = actualUser;
    req.effectiveUser = actualUser;
    req.isPreviewMode = false;

    // Admin-only perspective switcher for testing RBAC roles cleanly
    const previewHeader = req.headers['x-preview-user-id'];
    if (actualUser.role === 'ADMIN' && previewHeader) {
      const previewId = parsePositiveInt(Array.isArray(previewHeader) ? previewHeader[0] : previewHeader);
      if (previewId && previewId !== actualUser.id) {
        const previewUser = await loadResolvedUserById(previewId);
        if (previewUser && previewUser.isActive) {
          req.effectiveUser = previewUser;
          req.isPreviewMode = true;
        }
      }
    }

    next();
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(401).json({ error: 'Invalid or expired authentication session.' });
  }
};

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.effectiveUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.effectiveUser.role)) {
      res.status(403).json({
        error: `Access denied. This action requires ${allowedRoles.join(' or ')} permissions.`,
      });
      return;
    }
    next();
  };
}

export function requireActualAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.actualUser || req.actualUser.role !== 'ADMIN') {
    res.status(403).json({ error: 'Administrator privileges are required.' });
    return;
  }
  next();
}

export async function writeAuditLog(params: {
  req: AuthRequest;
  action: string;
  entityType: string;
  entityId?: string | number;
  previousValue?: unknown;
  newValue?: unknown;
  reason?: string;
}): Promise<void> {
  try {
    const actor = params.req.effectiveUser ?? params.req.actualUser;
    const ipRaw = params.req.headers['x-forwarded-for'] ?? params.req.socket.remoteAddress ?? '';
    const ipAddress = Array.isArray(ipRaw) ? ipRaw[0] ?? '' : String(ipRaw).split(',')[0]?.trim() ?? '';

    await db.insert(auditLogs).values({
      actorUserId: actor?.id ?? null,
      actorEmail: actor?.email ?? 'system',
      actorRole: actor?.role ?? 'SYSTEM',
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId !== undefined ? String(params.entityId) : '',
      previousValue: params.previousValue ?? null,
      newValue: params.newValue ?? null,
      reason: params.reason ?? '',
      ipAddress,
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}
