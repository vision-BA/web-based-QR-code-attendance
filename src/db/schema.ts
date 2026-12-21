import { relations } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const userRoleEnum = pgEnum('user_role', ['ADMIN', 'LECTURER', 'STUDENT', 'HOD']);
export const sessionStatusEnum = pgEnum('session_status', ['DRAFT', 'ACTIVE', 'CLOSED', 'EXPIRED']);
export const attendanceStatusEnum = pgEnum('attendance_status', ['PRESENT', 'LATE', 'ABSENT']);
export const attendanceMethodEnum = pgEnum('attendance_method', ['QR_SCAN', 'AUTO_ABSENT', 'MANUAL_CORRECTION']);

export const departments = pgTable('departments', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').default(''),
  hodEmail: text('hod_email'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').unique(),
    email: text('email').notNull().unique(),
    fullName: text('full_name').notNull(),
    phone: text('phone').default(''),
    role: userRoleEnum('role').notNull().default('STUDENT'),
    departmentId: integer('department_id').references(() => departments.id, { onDelete: 'set null' }),
    isActive: boolean('is_active').notNull().default(true),
    passwordHash: text('password_hash'),
    avatarUrl: text('avatar_url'),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_users_role').on(table.role),
    index('idx_users_department').on(table.departmentId),
  ]
);

export const students = pgTable(
  'students',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    studentNumber: text('student_number').notNull().unique(),
    departmentId: integer('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'restrict' }),
    program: text('program').notNull(),
    yearOfStudy: integer('year_of_study').notNull().default(1),
    admissionYear: integer('admission_year').notNull().default(2024),
    status: text('status').notNull().default('ACTIVE'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_students_department').on(table.departmentId)]
);

export const lecturers = pgTable(
  'lecturers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    staffNumber: text('staff_number').notNull().unique(),
    departmentId: integer('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'restrict' }),
    title: text('title').notNull().default('Lecturer'),
    officeLocation: text('office_location').default(''),
    specialization: text('specialization').default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_lecturers_department').on(table.departmentId)]
);

export const academicYears = pgTable('academic_years', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  isCurrent: boolean('is_current').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const semesters = pgTable(
  'semesters',
  {
    id: serial('id').primaryKey(),
    academicYearId: integer('academic_year_id')
      .notNull()
      .references(() => academicYears.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    termNumber: integer('term_number').notNull().default(1),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    isCurrent: boolean('is_current').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uq_semester_year_term').on(table.academicYearId, table.termNumber)]
);

export const courses = pgTable(
  'courses',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    title: text('title').notNull(),
    description: text('description').default(''),
    credits: integer('credits').notNull().default(3),
    departmentId: integer('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'restrict' }),
    semesterId: integer('semester_id')
      .notNull()
      .references(() => semesters.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_courses_department').on(table.departmentId),
    index('idx_courses_semester').on(table.semesterId),
  ]
);

export const enrollments = pgTable(
  'enrollments',
  {
    id: serial('id').primaryKey(),
    studentId: integer('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    semesterId: integer('semester_id')
      .notNull()
      .references(() => semesters.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('ENROLLED'),
    enrolledAt: timestamp('enrolled_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_enrollment_student_course_sem').on(
      table.studentId,
      table.courseId,
      table.semesterId
    ),
    index('idx_enrollments_course').on(table.courseId),
    index('idx_enrollments_student').on(table.studentId),
  ]
);

export const lecturerAssignments = pgTable(
  'lecturer_assignments',
  {
    id: serial('id').primaryKey(),
    lecturerId: integer('lecturer_id')
      .notNull()
      .references(() => lecturers.id, { onDelete: 'cascade' }),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    semesterId: integer('semester_id')
      .notNull()
      .references(() => semesters.id, { onDelete: 'restrict' }),
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_assignment_lecturer_course_sem').on(
      table.lecturerId,
      table.courseId,
      table.semesterId
    ),
    index('idx_assignments_course').on(table.courseId),
  ]
);

export const attendanceSessions = pgTable(
  'attendance_sessions',
  {
    id: serial('id').primaryKey(),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    lecturerId: integer('lecturer_id')
      .notNull()
      .references(() => lecturers.id, { onDelete: 'restrict' }),
    semesterId: integer('semester_id')
      .notNull()
      .references(() => semesters.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    venue: text('venue').default('Main Lecture Hall'),
    sessionDate: date('session_date').notNull(),
    startTime: text('start_time').notNull(),
    durationMinutes: integer('duration_minutes').notNull().default(60),
    lateThresholdMinutes: integer('late_threshold_minutes').notNull().default(15),
    qrIntervalSeconds: integer('qr_interval_seconds').notNull().default(30),
    status: sessionStatusEnum('status').notNull().default('DRAFT'),
    startedAt: timestamp('started_at'),
    expiresAt: timestamp('expires_at'),
    closedAt: timestamp('closed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_sessions_course').on(table.courseId),
    index('idx_sessions_lecturer').on(table.lecturerId),
    index('idx_sessions_status').on(table.status),
    index('idx_sessions_date').on(table.sessionDate),
  ]
);

export const qrTokens = pgTable(
  'qr_tokens',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => attendanceSessions.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    tokenPrefix: text('token_prefix').notNull(),
    issuedAt: timestamp('issued_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    isRevoked: boolean('is_revoked').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_qr_tokens_session').on(table.sessionId),
    index('idx_qr_tokens_expires').on(table.expiresAt),
  ]
);

export const attendanceRecords = pgTable(
  'attendance_records',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => attendanceSessions.id, { onDelete: 'cascade' }),
    studentId: integer('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    status: attendanceStatusEnum('status').notNull(),
    method: attendanceMethodEnum('method').notNull().default('QR_SCAN'),
    qrTokenId: integer('qr_token_id').references(() => qrTokens.id, { onDelete: 'set null' }),
    markedAt: timestamp('marked_at').defaultNow().notNull(),
    correctedByUserId: integer('corrected_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    correctionReason: text('correction_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_attendance_session_student').on(table.sessionId, table.studentId),
    index('idx_attendance_student').on(table.studentId),
    index('idx_attendance_status').on(table.status),
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').default(''),
    previousValue: jsonb('previous_value'),
    newValue: jsonb('new_value'),
    reason: text('reason').default(''),
    ipAddress: text('ip_address').default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_created_at').on(table.createdAt),
    index('idx_audit_entity').on(table.entityType, table.entityId),
  ]
);

export const systemSettings = pgTable('system_settings', {
  id: serial('id').primaryKey(),
  settingKey: text('setting_key').notNull().unique(),
  institutionName: text('institution_name').notNull().default('University Attendance System'),
  defaultSessionDurationMinutes: integer('default_session_duration_minutes').notNull().default(60),
  defaultLateThresholdMinutes: integer('default_late_threshold_minutes').notNull().default(15),
  defaultQrRefreshSeconds: integer('default_qr_refresh_seconds').notNull().default(30),
  lowAttendanceThresholdPercent: integer('low_attendance_threshold_percent').notNull().default(75),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const departmentsRelations = relations(departments, ({ many }) => ({
  users: many(users),
  students: many(students),
  lecturers: many(lecturers),
  courses: many(courses),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  department: one(departments, {
    fields: [users.departmentId],
    references: [departments.id],
  }),
  studentProfile: one(students, {
    fields: [users.id],
    references: [students.userId],
  }),
  lecturerProfile: one(lecturers, {
    fields: [users.id],
    references: [lecturers.userId],
  }),
  auditLogs: many(auditLogs),
}));

export const coursesRelations = relations(courses, ({ one, many }) => ({
  department: one(departments, {
    fields: [courses.departmentId],
    references: [departments.id],
  }),
  semester: one(semesters, {
    fields: [courses.semesterId],
    references: [semesters.id],
  }),
  enrollments: many(enrollments),
  lecturerAssignments: many(lecturerAssignments),
  attendanceSessions: many(attendanceSessions),
}));
