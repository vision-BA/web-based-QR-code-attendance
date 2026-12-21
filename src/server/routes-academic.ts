import { Router } from 'express';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  academicYears,
  attendanceRecords,
  attendanceSessions,
  auditLogs,
  courses,
  departments,
  enrollments,
  lecturerAssignments,
  lecturers,
  semesters,
  students,
  systemSettings,
  users,
} from '../db/schema.ts';
import {
  type AuthRequest,
  requireActualAdmin,
  requireAuth,
  requireRole,
  writeAuditLog,
} from '../middleware/auth.ts';
import { hashPassword, isPgUniqueViolation, parsePositiveInt } from '../lib/security.ts';
import { formatDbError, getSystemSettings } from './helpers.ts';

export const academicRouter = Router();

academicRouter.use(requireAuth);

// --- Departments ---
academicRouter.get('/departments', async (req: AuthRequest, res) => {
  try {
    const role = req.effectiveUser!.role;
    const deptId = req.effectiveUser!.departmentId;
    const rows =
      role === 'HOD' && deptId
        ? await db.select().from(departments).where(eq(departments.id, deptId)).orderBy(departments.name)
        : await db.select().from(departments).orderBy(departments.name);

    const studentCounts = await db
      .select({ departmentId: students.departmentId, cnt: sql<number>`count(*)::int` })
      .from(students)
      .groupBy(students.departmentId);
    const courseCounts = await db
      .select({ departmentId: courses.departmentId, cnt: sql<number>`count(*)::int` })
      .from(courses)
      .groupBy(courses.departmentId);
    const lecCounts = await db
      .select({ departmentId: lecturers.departmentId, cnt: sql<number>`count(*)::int` })
      .from(lecturers)
      .groupBy(lecturers.departmentId);

    const sMap = new Map(studentCounts.map((r) => [r.departmentId, r.cnt]));
    const cMap = new Map(courseCounts.map((r) => [r.departmentId, r.cnt]));
    const lMap = new Map(lecCounts.map((r) => [r.departmentId, r.cnt]));

    res.json({
      departments: rows.map((d) => ({
        ...d,
        studentCount: sMap.get(d.id) ?? 0,
        courseCount: cMap.get(d.id) ?? 0,
        lecturerCount: lMap.get(d.id) ?? 0,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load departments.') });
  }
});

const deptSchema = z.object({
  code: z.string().trim().min(2).max(12),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional().default(''),
  hodEmail: z.string().trim().email().optional().or(z.literal('')).nullable(),
});

academicRouter.post('/departments', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = deptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid department data.' });
    return;
  }
  try {
    const [created] = await db
      .insert(departments)
      .values({
        code: parsed.data.code.toUpperCase(),
        name: parsed.data.name,
        description: parsed.data.description,
        hodEmail: parsed.data.hodEmail || null,
      })
      .returning();
    await writeAuditLog({
      req,
      action: 'DEPARTMENT_CREATED',
      entityType: 'DEPARTMENT',
      entityId: created!.id,
      newValue: created,
    });
    res.status(201).json({ department: created });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({ error: 'A department with that code already exists.' });
      return;
    }
    res.status(500).json({ error: formatDbError(err, 'Failed to create department.') });
  }
});

academicRouter.patch('/departments/:id', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid department ID.' });
    return;
  }
  const parsed = deptSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid department data.' });
    return;
  }
  try {
    const [existing] = await db.select().from(departments).where(eq(departments.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }
    const [updated] = await db
      .update(departments)
      .set({
        ...(parsed.data.code ? { code: parsed.data.code.toUpperCase() } : {}),
        ...(parsed.data.name ? { name: parsed.data.name } : {}),
        ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
        ...(parsed.data.hodEmail !== undefined ? { hodEmail: parsed.data.hodEmail || null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(departments.id, id))
      .returning();
    await writeAuditLog({
      req,
      action: 'DEPARTMENT_UPDATED',
      entityType: 'DEPARTMENT',
      entityId: id,
      previousValue: existing,
      newValue: updated,
    });
    res.json({ department: updated });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({ error: 'A department with that code already exists.' });
      return;
    }
    res.status(500).json({ error: formatDbError(err, 'Failed to update department.') });
  }
});

academicRouter.delete('/departments/:id', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid department ID.' });
    return;
  }
  try {
    const [existing] = await db.select().from(departments).where(eq(departments.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }
    await db.delete(departments).where(eq(departments.id, id));
    await writeAuditLog({
      req,
      action: 'DEPARTMENT_DELETED',
      entityType: 'DEPARTMENT',
      entityId: id,
      previousValue: existing,
    });
    res.json({ deleted: true });
  } catch (err) {
    res.status(409).json({
      error: 'Cannot delete department while students, lecturers, or courses are assigned to it.',
      detail: formatDbError(err, ''),
    });
  }
});

// --- Users & Accounts (Admin) ---
academicRouter.get('/users', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  try {
    const roleFilter = String(req.query.role ?? '').trim().toUpperCase();
    const search = String(req.query.search ?? '').trim();

    const conditions = [];
    if (['ADMIN', 'LECTURER', 'STUDENT', 'HOD'].includes(roleFilter)) {
      conditions.push(eq(users.role, roleFilter as 'ADMIN' | 'LECTURER' | 'STUDENT' | 'HOD'));
    }
    if (search) {
      conditions.push(or(ilike(users.fullName, `%${search}%`), ilike(users.email, `%${search}%`)));
    }

    const userRows = await db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        role: users.role,
        departmentId: users.departmentId,
        departmentName: departments.name,
        departmentCode: departments.code,
        isActive: users.isActive,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
        studentNumber: students.studentNumber,
        program: students.program,
        yearOfStudy: students.yearOfStudy,
        studentId: students.id,
        staffNumber: lecturers.staffNumber,
        lecturerTitle: lecturers.title,
        lecturerId: lecturers.id,
      })
      .from(users)
      .leftJoin(departments, eq(users.departmentId, departments.id))
      .leftJoin(students, eq(users.id, students.userId))
      .leftJoin(lecturers, eq(users.id, lecturers.userId))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(users.createdAt));

    res.json({ users: userRows });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to fetch users.') });
  }
});

const createUserSchema = z.object({
  email: z.string().trim().email(),
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(40).optional().default(''),
  role: z.enum(['ADMIN', 'LECTURER', 'STUDENT', 'HOD']),
  departmentId: z.number().int().positive().nullable().optional(),
  password: z.string().min(8).max(120).optional(),
  studentNumber: z.string().trim().max(40).optional(),
  program: z.string().trim().max(120).optional(),
  yearOfStudy: z.number().int().min(1).max(6).optional(),
  staffNumber: z.string().trim().max(40).optional(),
  title: z.string().trim().max(80).optional(),
  officeLocation: z.string().trim().max(120).optional(),
});

academicRouter.post('/users', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid user details.' });
    return;
  }
  const data = parsed.data;
  if ((data.role === 'STUDENT' || data.role === 'LECTURER' || data.role === 'HOD') && !data.departmentId) {
    res.status(400).json({ error: 'Department is required for Student, Lecturer, and HOD accounts.' });
    return;
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          email: data.email.toLowerCase(),
          fullName: data.fullName,
          phone: data.phone,
          role: data.role,
          departmentId: data.departmentId ?? null,
          isActive: true,
          passwordHash: data.password ? hashPassword(data.password) : null,
        })
        .returning();

      if (data.role === 'STUDENT' && data.departmentId) {
        const studentNumber = data.studentNumber?.trim() || `STU-${new Date().getFullYear()}-${String(created!.id).padStart(3, '0')}`;
        await tx.insert(students).values({
          userId: created!.id,
          studentNumber,
          departmentId: data.departmentId,
          program: data.program?.trim() || 'Undergraduate Program',
          yearOfStudy: data.yearOfStudy ?? 1,
          admissionYear: new Date().getFullYear(),
        });
      }

      if (data.role === 'LECTURER' && data.departmentId) {
        const staffNumber = data.staffNumber?.trim() || `LEC-${new Date().getFullYear()}-${String(created!.id).padStart(3, '0')}`;
        await tx.insert(lecturers).values({
          userId: created!.id,
          staffNumber,
          departmentId: data.departmentId,
          title: data.title?.trim() || 'Lecturer',
          officeLocation: data.officeLocation?.trim() || '',
        });
      }

      return created!;
    });

    await writeAuditLog({
      req,
      action: 'USER_CREATED',
      entityType: 'USER',
      entityId: result.id,
      newValue: { email: result.email, role: result.role, fullName: result.fullName },
    });

    res.status(201).json({
      user: {
        id: result.id,
        email: result.email,
        fullName: result.fullName,
        role: result.role,
        departmentId: result.departmentId,
        isActive: result.isActive,
      },
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({ error: 'A user with that email, student number, or staff number already exists.' });
      return;
    }
    res.status(500).json({ error: formatDbError(err, 'Failed to create user.') });
  }
});

const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  role: z.enum(['ADMIN', 'LECTURER', 'STUDENT', 'HOD']).optional(),
  departmentId: z.number().int().positive().nullable().optional(),
  isActive: z.boolean().optional(),
});

academicRouter.patch('/users/:id', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid update payload.' });
    return;
  }
  if (id === req.actualUser!.id && parsed.data.isActive === false) {
    res.status(400).json({ error: 'You cannot deactivate your own administrator account.' });
    return;
  }
  try {
    const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const [updated] = await db
      .update(users)
      .set({
        ...(parsed.data.fullName ? { fullName: parsed.data.fullName } : {}),
        ...(parsed.data.phone !== undefined ? { phone: parsed.data.phone } : {}),
        ...(parsed.data.role ? { role: parsed.data.role } : {}),
        ...(parsed.data.departmentId !== undefined ? { departmentId: parsed.data.departmentId } : {}),
        ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();

    const action =
      parsed.data.isActive !== undefined && parsed.data.isActive !== existing.isActive
        ? parsed.data.isActive
          ? 'USER_ACTIVATED'
          : 'USER_DEACTIVATED'
        : 'USER_UPDATED';

    await writeAuditLog({
      req,
      action,
      entityType: 'USER',
      entityId: id,
      previousValue: {
        fullName: existing.fullName,
        role: existing.role,
        departmentId: existing.departmentId,
        isActive: existing.isActive,
      },
      newValue: {
        fullName: updated!.fullName,
        role: updated!.role,
        departmentId: updated!.departmentId,
        isActive: updated!.isActive,
      },
    });

    res.json({
      user: {
        id: updated!.id,
        email: updated!.email,
        fullName: updated!.fullName,
        role: updated!.role,
        departmentId: updated!.departmentId,
        isActive: updated!.isActive,
      },
    });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to update user.') });
  }
});

// --- Students & Lecturers lookup ---
academicRouter.get('/students', requireRole('ADMIN', 'HOD', 'LECTURER'), async (req: AuthRequest, res) => {
  try {
    const role = req.effectiveUser!.role;
    const deptFilter =
      role === 'HOD' ? req.effectiveUser!.departmentId : parsePositiveInt(req.query.departmentId);

    const rows = await db
      .select({
        id: students.id,
        userId: students.userId,
        studentNumber: students.studentNumber,
        fullName: users.fullName,
        email: users.email,
        isActive: users.isActive,
        departmentId: students.departmentId,
        departmentCode: departments.code,
        departmentName: departments.name,
        program: students.program,
        yearOfStudy: students.yearOfStudy,
        status: students.status,
      })
      .from(students)
      .innerJoin(users, eq(students.userId, users.id))
      .innerJoin(departments, eq(students.departmentId, departments.id))
      .where(deptFilter ? eq(students.departmentId, deptFilter) : undefined)
      .orderBy(students.studentNumber);

    res.json({ students: rows });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load students.') });
  }
});

academicRouter.get('/lecturers', requireRole('ADMIN', 'HOD'), async (req: AuthRequest, res) => {
  try {
    const role = req.effectiveUser!.role;
    const deptFilter =
      role === 'HOD' ? req.effectiveUser!.departmentId : parsePositiveInt(req.query.departmentId);

    const rows = await db
      .select({
        id: lecturers.id,
        userId: lecturers.userId,
        staffNumber: lecturers.staffNumber,
        fullName: users.fullName,
        email: users.email,
        isActive: users.isActive,
        departmentId: lecturers.departmentId,
        departmentCode: departments.code,
        departmentName: departments.name,
        title: lecturers.title,
        officeLocation: lecturers.officeLocation,
        specialization: lecturers.specialization,
      })
      .from(lecturers)
      .innerJoin(users, eq(lecturers.userId, users.id))
      .innerJoin(departments, eq(lecturers.departmentId, departments.id))
      .where(deptFilter ? eq(lecturers.departmentId, deptFilter) : undefined)
      .orderBy(users.fullName);

    res.json({ lecturers: rows });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load lecturers.') });
  }
});

// --- Academic Years & Semesters ---
academicRouter.get('/academic-years', async (_req, res) => {
  try {
    const years = await db.select().from(academicYears).orderBy(desc(academicYears.startDate));
    const sems = await db.select().from(semesters).orderBy(desc(semesters.startDate));
    res.json({ academicYears: years, semesters: sems });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load academic calendar.') });
  }
});

const academicYearSchema = z.object({
  name: z.string().trim().min(4).max(30),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  isCurrent: z.boolean().optional().default(false),
});

academicRouter.post('/academic-years', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = academicYearSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid academic year.' });
    return;
  }
  try {
    const created = await db.transaction(async (tx) => {
      if (parsed.data.isCurrent) {
        await tx.update(academicYears).set({ isCurrent: false });
      }
      const [row] = await tx.insert(academicYears).values(parsed.data).returning();
      return row!;
    });
    await writeAuditLog({
      req,
      action: 'ACADEMIC_YEAR_CREATED',
      entityType: 'ACADEMIC_YEAR',
      entityId: created.id,
      newValue: created,
    });
    res.status(201).json({ academicYear: created });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({ error: 'Academic year already exists.' });
      return;
    }
    res.status(500).json({ error: formatDbError(err, 'Failed to create academic year.') });
  }
});

const semesterSchema = z.object({
  academicYearId: z.number().int().positive(),
  name: z.string().trim().min(2).max(60),
  termNumber: z.number().int().min(1).max(4),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  isCurrent: z.boolean().optional().default(false),
});

academicRouter.post('/semesters', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = semesterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid semester data.' });
    return;
  }
  try {
    const created = await db.transaction(async (tx) => {
      if (parsed.data.isCurrent) {
        await tx.update(semesters).set({ isCurrent: false });
      }
      const [row] = await tx.insert(semesters).values(parsed.data).returning();
      return row!;
    });
    await writeAuditLog({
      req,
      action: 'SEMESTER_CREATED',
      entityType: 'SEMESTER',
      entityId: created.id,
      newValue: created,
    });
    res.status(201).json({ semester: created });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({ error: 'That term number already exists for this academic year.' });
      return;
    }
    res.status(500).json({ error: formatDbError(err, 'Failed to create semester.') });
  }
});

// --- Courses ---
academicRouter.get('/courses', async (req: AuthRequest, res) => {
  try {
    const user = req.effectiveUser!;
    const rows = await db
      .select({
        id: courses.id,
        code: courses.code,
        title: courses.title,
        description: courses.description,
        credits: courses.credits,
        departmentId: courses.departmentId,
        departmentCode: departments.code,
        departmentName: departments.name,
        semesterId: courses.semesterId,
        semesterName: semesters.name,
        isActive: courses.isActive,
      })
      .from(courses)
      .innerJoin(departments, eq(courses.departmentId, departments.id))
      .innerJoin(semesters, eq(courses.semesterId, semesters.id))
      .orderBy(courses.code);

    const enrollCounts = await db
      .select({ courseId: enrollments.courseId, cnt: sql<number>`count(*)::int` })
      .from(enrollments)
      .groupBy(enrollments.courseId);
    const eMap = new Map(enrollCounts.map((r) => [r.courseId, r.cnt]));

    const assignments = await db
      .select({
        courseId: lecturerAssignments.courseId,
        lecturerId: lecturerAssignments.lecturerId,
        lecturerName: users.fullName,
      })
      .from(lecturerAssignments)
      .innerJoin(lecturers, eq(lecturerAssignments.lecturerId, lecturers.id))
      .innerJoin(users, eq(lecturers.userId, users.id));
    const aMap = new Map<number, { lecturerId: number; lecturerName: string }[]>();
    for (const a of assignments) {
      const list = aMap.get(a.courseId) ?? [];
      list.push({ lecturerId: a.lecturerId, lecturerName: a.lecturerName });
      aMap.set(a.courseId, list);
    }

    let filtered = rows;
    if (user.role === 'HOD' && user.departmentId) {
      filtered = rows.filter((c) => c.departmentId === user.departmentId);
    } else if (user.role === 'LECTURER' && user.lecturerId) {
      const assignedIds = new Set(
        assignments.filter((a) => a.lecturerId === user.lecturerId).map((a) => a.courseId)
      );
      filtered = rows.filter((c) => assignedIds.has(c.id));
    } else if (user.role === 'STUDENT' && user.studentId) {
      const stuEnrolls = await db
        .select({ courseId: enrollments.courseId })
        .from(enrollments)
        .where(eq(enrollments.studentId, user.studentId));
      const enrolledIds = new Set(stuEnrolls.map((e) => e.courseId));
      filtered = rows.filter((c) => enrolledIds.has(c.id));
    }

    res.json({
      courses: filtered.map((c) => ({
        ...c,
        enrolledCount: eMap.get(c.id) ?? 0,
        lecturers: aMap.get(c.id) ?? [],
      })),
    });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load courses.') });
  }
});

const courseSchema = z.object({
  code: z.string().trim().min(3).max(20),
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(500).optional().default(''),
  credits: z.number().int().min(1).max(12),
  departmentId: z.number().int().positive(),
  semesterId: z.number().int().positive(),
  isActive: z.boolean().optional().default(true),
});

academicRouter.post('/courses', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = courseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid course data.' });
    return;
  }
  try {
    const [created] = await db
      .insert(courses)
      .values({ ...parsed.data, code: parsed.data.code.toUpperCase() })
      .returning();
    await writeAuditLog({
      req,
      action: 'COURSE_CREATED',
      entityType: 'COURSE',
      entityId: created!.id,
      newValue: created,
    });
    res.status(201).json({ course: created });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({ error: 'A course with that code already exists.' });
      return;
    }
    res.status(500).json({ error: formatDbError(err, 'Failed to create course.') });
  }
});

academicRouter.patch('/courses/:id', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid course ID.' });
    return;
  }
  const parsed = courseSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid course update.' });
    return;
  }
  try {
    const [existing] = await db.select().from(courses).where(eq(courses.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const [updated] = await db
      .update(courses)
      .set({
        ...parsed.data,
        ...(parsed.data.code ? { code: parsed.data.code.toUpperCase() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(courses.id, id))
      .returning();
    await writeAuditLog({
      req,
      action: 'COURSE_UPDATED',
      entityType: 'COURSE',
      entityId: id,
      previousValue: existing,
      newValue: updated,
    });
    res.json({ course: updated });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to update course.') });
  }
});

academicRouter.delete('/courses/:id', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid course ID.' });
    return;
  }
  try {
    const [existing] = await db.select().from(courses).where(eq(courses.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    await db.delete(courses).where(eq(courses.id, id));
    await writeAuditLog({
      req,
      action: 'COURSE_DELETED',
      entityType: 'COURSE',
      entityId: id,
      previousValue: existing,
    });
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to delete course.') });
  }
});

// --- Enrollments ---
academicRouter.get('/enrollments', requireRole('ADMIN', 'HOD', 'LECTURER'), async (req: AuthRequest, res) => {
  try {
    const courseId = parsePositiveInt(req.query.courseId);
    const rows = await db
      .select({
        id: enrollments.id,
        studentId: enrollments.studentId,
        studentNumber: students.studentNumber,
        studentName: users.fullName,
        courseId: enrollments.courseId,
        courseCode: courses.code,
        courseTitle: courses.title,
        semesterId: enrollments.semesterId,
        semesterName: semesters.name,
        status: enrollments.status,
        enrolledAt: enrollments.enrolledAt,
      })
      .from(enrollments)
      .innerJoin(students, eq(enrollments.studentId, students.id))
      .innerJoin(users, eq(students.userId, users.id))
      .innerJoin(courses, eq(enrollments.courseId, courses.id))
      .innerJoin(semesters, eq(enrollments.semesterId, semesters.id))
      .where(courseId ? eq(enrollments.courseId, courseId) : undefined)
      .orderBy(courses.code, students.studentNumber);

    res.json({ enrollments: rows });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load enrollments.') });
  }
});

const enrollmentSchema = z.object({
  studentId: z.number().int().positive(),
  courseId: z.number().int().positive(),
  semesterId: z.number().int().positive(),
});

academicRouter.post('/enrollments', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = enrollmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid student, course, and semester are required.' });
    return;
  }
  try {
    const [created] = await db.insert(enrollments).values(parsed.data).returning();
    await writeAuditLog({
      req,
      action: 'STUDENT_ENROLLED',
      entityType: 'ENROLLMENT',
      entityId: created!.id,
      newValue: created,
    });
    res.status(201).json({ enrollment: created });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({ error: 'Student is already enrolled in this course for the selected semester.' });
      return;
    }
    res.status(500).json({ error: formatDbError(err, 'Failed to enroll student.') });
  }
});

academicRouter.delete('/enrollments/:id', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid enrollment ID.' });
    return;
  }
  try {
    const [existing] = await db.select().from(enrollments).where(eq(enrollments.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Enrollment not found.' });
      return;
    }
    await db.delete(enrollments).where(eq(enrollments.id, id));
    await writeAuditLog({
      req,
      action: 'STUDENT_UNENROLLED',
      entityType: 'ENROLLMENT',
      entityId: id,
      previousValue: existing,
    });
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to remove enrollment.') });
  }
});

// --- Lecturer Assignments ---
academicRouter.get('/lecturer-assignments', requireRole('ADMIN', 'HOD'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: lecturerAssignments.id,
        lecturerId: lecturerAssignments.lecturerId,
        staffNumber: lecturers.staffNumber,
        lecturerName: users.fullName,
        courseId: lecturerAssignments.courseId,
        courseCode: courses.code,
        courseTitle: courses.title,
        semesterId: lecturerAssignments.semesterId,
        semesterName: semesters.name,
        assignedAt: lecturerAssignments.assignedAt,
      })
      .from(lecturerAssignments)
      .innerJoin(lecturers, eq(lecturerAssignments.lecturerId, lecturers.id))
      .innerJoin(users, eq(lecturers.userId, users.id))
      .innerJoin(courses, eq(lecturerAssignments.courseId, courses.id))
      .innerJoin(semesters, eq(lecturerAssignments.semesterId, semesters.id))
      .orderBy(courses.code);

    res.json({ assignments: rows });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load lecturer assignments.') });
  }
});

const assignmentSchema = z.object({
  lecturerId: z.number().int().positive(),
  courseId: z.number().int().positive(),
  semesterId: z.number().int().positive(),
});

academicRouter.post('/lecturer-assignments', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = assignmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid lecturer, course, and semester are required.' });
    return;
  }
  try {
    const [created] = await db.insert(lecturerAssignments).values(parsed.data).returning();
    await writeAuditLog({
      req,
      action: 'LECTURER_ASSIGNED',
      entityType: 'LECTURER_ASSIGNMENT',
      entityId: created!.id,
      newValue: created,
    });
    res.status(201).json({ assignment: created });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({ error: 'Lecturer is already assigned to this course for that semester.' });
      return;
    }
    res.status(500).json({ error: formatDbError(err, 'Failed to assign lecturer.') });
  }
});

academicRouter.delete('/lecturer-assignments/:id', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid assignment ID.' });
    return;
  }
  try {
    const [existing] = await db
      .select()
      .from(lecturerAssignments)
      .where(eq(lecturerAssignments.id, id))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Assignment not found.' });
      return;
    }
    await db.delete(lecturerAssignments).where(eq(lecturerAssignments.id, id));
    await writeAuditLog({
      req,
      action: 'LECTURER_UNASSIGNED',
      entityType: 'LECTURER_ASSIGNMENT',
      entityId: id,
      previousValue: existing,
    });
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to remove lecturer assignment.') });
  }
});

// --- System Settings ---
academicRouter.get('/settings', async (_req, res) => {
  try {
    const settings = await getSystemSettings();
    res.json({ settings });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load settings.') });
  }
});

const settingsSchema = z.object({
  institutionName: z.string().trim().min(2).max(160),
  defaultSessionDurationMinutes: z.number().int().min(10).max(240),
  defaultLateThresholdMinutes: z.number().int().min(0).max(120),
  defaultQrRefreshSeconds: z.number().int().min(10).max(120),
  lowAttendanceThresholdPercent: z.number().int().min(40).max(95),
});

academicRouter.patch('/settings', requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid settings values.' });
    return;
  }
  try {
    const prev = await getSystemSettings();
    const [updated] = await db
      .insert(systemSettings)
      .values({
        settingKey: 'default',
        ...parsed.data,
        updatedByUserId: req.effectiveUser!.id,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: systemSettings.settingKey,
        set: {
          ...parsed.data,
          updatedByUserId: req.effectiveUser!.id,
          updatedAt: new Date(),
        },
      })
      .returning();

    await writeAuditLog({
      req,
      action: 'SETTINGS_UPDATED',
      entityType: 'SYSTEM_SETTINGS',
      entityId: 'default',
      previousValue: prev,
      newValue: updated,
    });
    res.json({ settings: updated });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to update settings.') });
  }
});

// --- Audit Logs ---
academicRouter.get('/audit-logs', requireRole('ADMIN', 'HOD'), async (req: AuthRequest, res) => {
  try {
    const limit = Math.min(200, Math.max(10, parsePositiveInt(req.query.limit) ?? 100));
    const actionFilter = String(req.query.action ?? '').trim();
    const rows = await db
      .select()
      .from(auditLogs)
      .where(actionFilter ? ilike(auditLogs.action, `%${actionFilter}%`) : undefined)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit);
    res.json({ logs: rows });
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to load audit logs.') });
  }
});

// --- Database JSON Backup (Actual Admin Only) ---
academicRouter.get('/admin/backup', requireActualAdmin, async (req: AuthRequest, res) => {
  try {
    const [
      deptRows,
      userRows,
      studentRows,
      lecturerRows,
      yearRows,
      semesterRows,
      courseRows,
      enrollmentRows,
      assignmentRows,
      sessionRows,
      recordRows,
      settingsRows,
      auditRows,
    ] = await Promise.all([
      db.select().from(departments),
      db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          role: users.role,
          departmentId: users.departmentId,
          isActive: users.isActive,
          createdAt: users.createdAt,
        })
        .from(users),
      db.select().from(students),
      db.select().from(lecturers),
      db.select().from(academicYears),
      db.select().from(semesters),
      db.select().from(courses),
      db.select().from(enrollments),
      db.select().from(lecturerAssignments),
      db.select().from(attendanceSessions),
      db.select().from(attendanceRecords),
      db.select().from(systemSettings),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(1000),
    ]);

    await writeAuditLog({
      req,
      action: 'DATABASE_BACKUP_EXPORTED',
      entityType: 'SYSTEM',
      entityId: 'backup',
      newValue: { sessions: sessionRows.length, records: recordRows.length, users: userRows.length },
    });

    const snapshot = {
      exportedAt: new Date().toISOString(),
      schemaVersion: '1.0',
      exportedBy: req.actualUser!.email,
      data: {
        departments: deptRows,
        users: userRows,
        students: studentRows,
        lecturers: lecturerRows,
        academicYears: yearRows,
        semesters: semesterRows,
        courses: courseRows,
        enrollments: enrollmentRows,
        lecturerAssignments: assignmentRows,
        attendanceSessions: sessionRows,
        attendanceRecords: recordRows,
        systemSettings: settingsRows,
        auditLogs: auditRows,
      },
    };

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="quorum-backup-${stamp}.json"`);
    res.send(JSON.stringify(snapshot, null, 2));
  } catch (err) {
    res.status(500).json({ error: formatDbError(err, 'Failed to generate database backup.') });
  }
});
