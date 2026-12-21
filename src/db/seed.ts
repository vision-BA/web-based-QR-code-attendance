import { eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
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
  qrTokens,
  semesters,
  students,
  systemSettings,
  users,
} from './schema.ts';
import { generateQrToken } from '../lib/security.ts';

let seedPromise: Promise<boolean> | null = null;

export async function ensureDatabaseSeeded(): Promise<boolean> {
  if (!seedPromise) {
    seedPromise = runSeed().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function runSeed(): Promise<boolean> {
  const existingDepts = await db.select({ count: sql<number>`count(*)::int` }).from(departments);
  if ((existingDepts[0]?.count ?? 0) > 0) {
    return false;
  }

  // 1. System Settings
  await db
    .insert(systemSettings)
    .values({
      settingKey: 'default',
      institutionName: 'St. Jude University',
      defaultSessionDurationMinutes: 60,
      defaultLateThresholdMinutes: 15,
      defaultQrRefreshSeconds: 30,
      lowAttendanceThresholdPercent: 75,
    })
    .onConflictDoNothing();

  // 2. Departments
  const insertedDepts = await db
    .insert(departments)
    .values([
      {
        code: 'CSC',
        name: 'Computer Science',
        description: 'Software engineering, distributed systems, algorithms, and data science.',
        hodEmail: 'hod.csc@stjude.edu',
      },
      {
        code: 'EEE',
        name: 'Electrical Engineering',
        description: 'Power systems, embedded electronics, signal processing, and control theory.',
        hodEmail: 'hod.eee@stjude.edu',
      },
      {
        code: 'BUS',
        name: 'Business Administration',
        description: 'Corporate finance, organizational strategy, analytics, and operations.',
        hodEmail: 'hod.bus@stjude.edu',
      },
    ])
    .returning();

  const deptByCode = new Map(insertedDepts.map((d) => [d.code, d]));
  const csc = deptByCode.get('CSC')!;
  const eee = deptByCode.get('EEE')!;
  const bus = deptByCode.get('BUS')!;

  // 3. Academic Years & Semesters
  const insertedYears = await db
    .insert(academicYears)
    .values([
      { name: '2025/2026', startDate: '2025-09-01', endDate: '2026-06-30', isCurrent: false },
      { name: '2026/2027', startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true },
    ])
    .returning();

  const year2526 = insertedYears.find((y) => y.name === '2025/2026')!;
  const year2627 = insertedYears.find((y) => y.name === '2026/2027')!;

  const insertedSemesters = await db
    .insert(semesters)
    .values([
      {
        academicYearId: year2526.id,
        name: 'Spring 2026',
        termNumber: 2,
        startDate: '2026-01-12',
        endDate: '2026-05-22',
        isCurrent: false,
      },
      {
        academicYearId: year2627.id,
        name: 'Fall 2026',
        termNumber: 1,
        startDate: '2026-09-07',
        endDate: '2026-12-22',
        isCurrent: true,
      },
      {
        academicYearId: year2627.id,
        name: 'Spring 2027',
        termNumber: 2,
        startDate: '2027-01-18',
        endDate: '2027-05-28',
        isCurrent: false,
      },
    ])
    .returning();

  const currentSem = insertedSemesters.find((s) => s.isCurrent)!;

  // 4. Users (Admin, 3 HODs, 4 Lecturers, 18 Students)
  const adminInsert = await db
    .insert(users)
    .values({
      email: 'isiahmafeelingz@gmail.com',
      fullName: 'Isiah Mafeelingz',
      phone: '+44 20 7946 0100',
      role: 'ADMIN',
      departmentId: null,
      isActive: true,
    })
    .onConflictDoUpdate({
      target: users.email,
      set: { role: 'ADMIN', isActive: true },
    })
    .returning();
  const adminUser = adminInsert[0]!;

  const hodRows = await db
    .insert(users)
    .values([
      {
        email: 'hod.csc@stjude.edu',
        fullName: 'Prof. Eleanor Vance',
        phone: '+44 20 7946 0201',
        role: 'HOD',
        departmentId: csc.id,
        isActive: true,
      },
      {
        email: 'hod.eee@stjude.edu',
        fullName: 'Prof. Marcus Thorne',
        phone: '+44 20 7946 0202',
        role: 'HOD',
        departmentId: eee.id,
        isActive: true,
      },
      {
        email: 'hod.bus@stjude.edu',
        fullName: 'Prof. Priya Nair',
        phone: '+44 20 7946 0203',
        role: 'HOD',
        departmentId: bus.id,
        isActive: true,
      },
    ])
    .returning();

  const lecturerUsers = await db
    .insert(users)
    .values([
      {
        email: 'd.okafor@stjude.edu',
        fullName: 'Dr. David Okafor',
        phone: '+44 20 7946 0301',
        role: 'LECTURER',
        departmentId: csc.id,
        isActive: true,
      },
      {
        email: 'h.lindqvist@stjude.edu',
        fullName: 'Dr. Hannah Lindqvist',
        phone: '+44 20 7946 0302',
        role: 'LECTURER',
        departmentId: csc.id,
        isActive: true,
      },
      {
        email: 's.mensah@stjude.edu',
        fullName: 'Dr. Samuel Mensah',
        phone: '+44 20 7946 0303',
        role: 'LECTURER',
        departmentId: eee.id,
        isActive: true,
      },
      {
        email: 'c.bennett@stjude.edu',
        fullName: 'Dr. Clara Bennett',
        phone: '+44 20 7946 0304',
        role: 'LECTURER',
        departmentId: bus.id,
        isActive: true,
      },
    ])
    .returning();

  const insertedLecturers = await db
    .insert(lecturers)
    .values([
      {
        userId: lecturerUsers[0]!.id,
        staffNumber: 'LEC-2019-014',
        departmentId: csc.id,
        title: 'Senior Lecturer',
        officeLocation: 'Turing Block, Room 312',
        specialization: 'Distributed Systems & Cloud Architecture',
      },
      {
        userId: lecturerUsers[1]!.id,
        staffNumber: 'LEC-2021-027',
        departmentId: csc.id,
        title: 'Associate Professor',
        officeLocation: 'Turing Block, Room 404',
        specialization: 'Database Internals & Security',
      },
      {
        userId: lecturerUsers[2]!.id,
        staffNumber: 'LEC-2018-009',
        departmentId: eee.id,
        title: 'Senior Lecturer',
        officeLocation: 'Maxwell Hall, Room 210',
        specialization: 'Embedded Systems & DSP',
      },
      {
        userId: lecturerUsers[3]!.id,
        staffNumber: 'LEC-2020-019',
        departmentId: bus.id,
        title: 'Lecturer',
        officeLocation: 'Keynes Building, Room 118',
        specialization: 'Corporate Finance & Quantitative Methods',
      },
    ])
    .returning();

  const studentSpecs = [
    { name: 'Amara Nwosu', email: 'a.nwosu@stjude.edu', num: 'STU-2026-001', dept: csc.id, program: 'BSc Computer Science', year: 3, rate: 0.96 },
    { name: 'Liam Gallagher', email: 'l.gallagher@stjude.edu', num: 'STU-2026-002', dept: csc.id, program: 'BSc Computer Science', year: 3, rate: 0.88 },
    { name: 'Mei-Ling Zhou', email: 'm.zhou@stjude.edu', num: 'STU-2026-003', dept: csc.id, program: 'BSc Software Engineering', year: 3, rate: 0.95 },
    { name: 'Daniel Boateng', email: 'd.boateng@stjude.edu', num: 'STU-2026-004', dept: csc.id, program: 'BSc Computer Science', year: 3, rate: 0.58 },
    { name: 'Sofia Rossi', email: 's.rossi@stjude.edu', num: 'STU-2026-005', dept: csc.id, program: 'BSc Software Engineering', year: 2, rate: 0.90 },
    { name: 'Noah Al-Mansoor', email: 'n.almansoor@stjude.edu', num: 'STU-2026-006', dept: csc.id, program: 'BSc Computer Science', year: 2, rate: 0.64 },
    { name: 'Grace Adeyemi', email: 'g.adeyemi@stjude.edu', num: 'STU-2026-007', dept: csc.id, program: 'BSc Computer Science', year: 3, rate: 0.92 },
    { name: 'Ethan Patel', email: 'e.patel@stjude.edu', num: 'STU-2026-008', dept: csc.id, program: 'BSc Software Engineering', year: 3, rate: 0.82 },
    { name: 'Chloe Martin', email: 'c.martin@stjude.edu', num: 'STU-2026-009', dept: eee.id, program: 'BEng Electrical Engineering', year: 2, rate: 0.94 },
    { name: 'Kwame Asante', email: 'k.asante@stjude.edu', num: 'STU-2026-010', dept: eee.id, program: 'BEng Electrical Engineering', year: 2, rate: 0.85 },
    { name: 'Hannah Brooks', email: 'h.brooks@stjude.edu', num: 'STU-2026-011', dept: eee.id, program: 'BEng Electronic Systems', year: 3, rate: 0.55 },
    { name: 'Yuki Tanaka', email: 'y.tanaka@stjude.edu', num: 'STU-2026-012', dept: eee.id, program: 'BEng Electrical Engineering', year: 3, rate: 0.93 },
    { name: 'Owen Hughes', email: 'o.hughes@stjude.edu', num: 'STU-2026-013', dept: eee.id, program: 'BEng Electronic Systems', year: 2, rate: 0.78 },
    { name: 'Zara Hussain', email: 'z.hussain@stjude.edu', num: 'STU-2026-014', dept: bus.id, program: 'BBA Corporate Finance', year: 2, rate: 0.95 },
    { name: 'Lucas Fernandez', email: 'l.fernandez@stjude.edu', num: 'STU-2026-015', dept: bus.id, program: 'BBA Management', year: 3, rate: 0.62 },
    { name: 'Maya Kapoor', email: 'm.kapoor@stjude.edu', num: 'STU-2026-016', dept: bus.id, program: 'BBA Corporate Finance', year: 3, rate: 0.91 },
    { name: 'Benjamin Cole', email: 'b.cole@stjude.edu', num: 'STU-2026-017', dept: bus.id, program: 'BBA Business Analytics', year: 2, rate: 0.86 },
    { name: 'Fatima Diallo', email: 'f.diallo@stjude.edu', num: 'STU-2026-018', dept: bus.id, program: 'BBA Management', year: 3, rate: 0.89 },
  ];

  const insertedStudentUsers = await db
    .insert(users)
    .values(
      studentSpecs.map((s) => ({
        email: s.email,
        fullName: s.name,
        phone: '',
        role: 'STUDENT' as const,
        departmentId: s.dept,
        isActive: true,
      }))
    )
    .returning();

  const insertedStudents = await db
    .insert(students)
    .values(
      studentSpecs.map((s, idx) => ({
        userId: insertedStudentUsers[idx]!.id,
        studentNumber: s.num,
        departmentId: s.dept,
        program: s.program,
        yearOfStudy: s.year,
        admissionYear: 2027 - s.year,
        status: 'ACTIVE',
      }))
    )
    .returning();

  const studentRateById = new Map<number, number>();
  insertedStudents.forEach((st, idx) => {
    studentRateById.set(st.id, studentSpecs[idx]!.rate);
  });

  // 5. Courses
  const insertedCourses = await db
    .insert(courses)
    .values([
      {
        code: 'CSC 301',
        title: 'Distributed Systems',
        description: 'Consensus protocols, replication, fault tolerance, and microservices.',
        credits: 4,
        departmentId: csc.id,
        semesterId: currentSem.id,
      },
      {
        code: 'CSC 304',
        title: 'Database Systems & Design',
        description: 'Relational modeling, normalization, query optimization, and transactions.',
        credits: 3,
        departmentId: csc.id,
        semesterId: currentSem.id,
      },
      {
        code: 'CSC 208',
        title: 'Application Security',
        description: 'Web security fundamentals, cryptography, auth protocols, and auditing.',
        credits: 3,
        departmentId: csc.id,
        semesterId: currentSem.id,
      },
      {
        code: 'EEE 212',
        title: 'Embedded Microcontrollers',
        description: 'ARM Cortex architecture, interrupts, timers, and hardware interfacing.',
        credits: 4,
        departmentId: eee.id,
        semesterId: currentSem.id,
      },
      {
        code: 'EEE 305',
        title: 'Digital Signal Processing',
        description: 'Discrete Fourier transforms, FIR/IIR filtering, and spectral analysis.',
        credits: 3,
        departmentId: eee.id,
        semesterId: currentSem.id,
      },
      {
        code: 'BUS 201',
        title: 'Corporate Finance',
        description: 'Capital budgeting, valuation models, risk, and portfolio theory.',
        credits: 3,
        departmentId: bus.id,
        semesterId: currentSem.id,
      },
      {
        code: 'BUS 310',
        title: 'Operations & Analytics',
        description: 'Supply chain optimization, forecasting, and decision modeling.',
        credits: 3,
        departmentId: bus.id,
        semesterId: currentSem.id,
      },
    ])
    .returning();

  const courseByCode = new Map(insertedCourses.map((c) => [c.code, c]));
  const lecOkafor = insertedLecturers[0]!;
  const lecLindqvist = insertedLecturers[1]!;
  const lecMensah = insertedLecturers[2]!;
  const lecBennett = insertedLecturers[3]!;

  // 6. Lecturer Assignments
  await db.insert(lecturerAssignments).values([
    { lecturerId: lecOkafor.id, courseId: courseByCode.get('CSC 301')!.id, semesterId: currentSem.id },
    { lecturerId: lecLindqvist.id, courseId: courseByCode.get('CSC 304')!.id, semesterId: currentSem.id },
    { lecturerId: lecLindqvist.id, courseId: courseByCode.get('CSC 208')!.id, semesterId: currentSem.id },
    { lecturerId: lecMensah.id, courseId: courseByCode.get('EEE 212')!.id, semesterId: currentSem.id },
    { lecturerId: lecMensah.id, courseId: courseByCode.get('EEE 305')!.id, semesterId: currentSem.id },
    { lecturerId: lecBennett.id, courseId: courseByCode.get('BUS 201')!.id, semesterId: currentSem.id },
    { lecturerId: lecBennett.id, courseId: courseByCode.get('BUS 310')!.id, semesterId: currentSem.id },
  ]);

  // 7. Enrollments
  const enrollmentRows: { studentId: number; courseId: number; semesterId: number; status: string }[] = [];
  const enrolledByCourse = new Map<number, number[]>();

  for (const st of insertedStudents) {
    const deptCourses = insertedCourses.filter((c) => c.departmentId === st.departmentId);
    for (const c of deptCourses) {
      enrollmentRows.push({
        studentId: st.id,
        courseId: c.id,
        semesterId: currentSem.id,
        status: 'ENROLLED',
      });
      const list = enrolledByCourse.get(c.id) ?? [];
      list.push(st.id);
      enrolledByCourse.set(c.id, list);
    }
  }
  await db.insert(enrollments).values(enrollmentRows);

  // 8. Historical CLOSED Attendance Sessions (deterministic pseudo-random attendance)
  const formatDateDaysAgo = (daysAgo: number) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString().slice(0, 10);
  };

  const historicalSpecs = [
    { code: 'CSC 301', lec: lecOkafor.id, title: 'Lecture 1 — Clocks & Logical Time', venue: 'Turing Hall A', daysAgo: 28, time: '09:00' },
    { code: 'CSC 301', lec: lecOkafor.id, title: 'Lecture 2 — Replication Strategies', venue: 'Turing Hall A', daysAgo: 21, time: '09:00' },
    { code: 'CSC 301', lec: lecOkafor.id, title: 'Lecture 3 — Raft Consensus', venue: 'Turing Hall A', daysAgo: 14, time: '09:00' },
    { code: 'CSC 301', lec: lecOkafor.id, title: 'Lecture 4 — Fault Tolerance Labs', venue: 'Turing Lab 2', daysAgo: 7, time: '09:00' },
    { code: 'CSC 304', lec: lecLindqvist.id, title: 'Lecture 1 — Normal Forms (1NF–BCNF)', venue: 'Turing Room 204', daysAgo: 25, time: '11:00' },
    { code: 'CSC 304', lec: lecLindqvist.id, title: 'Lecture 2 — Indexing & B-Trees', venue: 'Turing Room 204', daysAgo: 18, time: '11:00' },
    { code: 'CSC 304', lec: lecLindqvist.id, title: 'Lecture 3 — MVCC & Isolation', venue: 'Turing Room 204', daysAgo: 11, time: '11:00' },
    { code: 'CSC 208', lec: lecLindqvist.id, title: 'Lecture 1 — Threat Modeling', venue: 'Turing Room 108', daysAgo: 19, time: '14:00' },
    { code: 'CSC 208', lec: lecLindqvist.id, title: 'Lecture 2 — Token & Auth Security', venue: 'Turing Room 108', daysAgo: 12, time: '14:00' },
    { code: 'EEE 212', lec: lecMensah.id, title: 'Lecture 1 — GPIO & Timers', venue: 'Maxwell Hall B', daysAgo: 22, time: '10:00' },
    { code: 'EEE 212', lec: lecMensah.id, title: 'Lecture 2 — Interrupt Handling', venue: 'Maxwell Hall B', daysAgo: 15, time: '10:00' },
    { code: 'EEE 212', lec: lecMensah.id, title: 'Lecture 3 — SPI & I2C Protocols', venue: 'Maxwell Lab 1', daysAgo: 8, time: '10:00' },
    { code: 'EEE 305', lec: lecMensah.id, title: 'Lecture 1 — Sampling Theorem', venue: 'Maxwell Hall A', daysAgo: 16, time: '13:00' },
    { code: 'EEE 305', lec: lecMensah.id, title: 'Lecture 2 — Fast Fourier Transform', venue: 'Maxwell Hall A', daysAgo: 9, time: '13:00' },
    { code: 'BUS 201', lec: lecBennett.id, title: 'Lecture 1 — Discounted Cash Flow', venue: 'Keynes Room 302', daysAgo: 20, time: '09:30' },
    { code: 'BUS 201', lec: lecBennett.id, title: 'Lecture 2 — Capital Structure', venue: 'Keynes Room 302', daysAgo: 13, time: '09:30' },
    { code: 'BUS 310', lec: lecBennett.id, title: 'Lecture 1 — Demand Forecasting', venue: 'Keynes Room 110', daysAgo: 10, time: '15:00' },
  ];

  let seedCounter = 1;
  for (const spec of historicalSpecs) {
    const course = courseByCode.get(spec.code)!;
    const sessionDate = formatDateDaysAgo(spec.daysAgo);
    const started = new Date();
    started.setDate(started.getDate() - spec.daysAgo);
    const closed = new Date(started.getTime() + 60 * 60 * 1000);

    const [sess] = await db
      .insert(attendanceSessions)
      .values({
        courseId: course.id,
        lecturerId: spec.lec,
        semesterId: currentSem.id,
        title: spec.title,
        venue: spec.venue,
        sessionDate,
        startTime: spec.time,
        durationMinutes: 60,
        lateThresholdMinutes: 15,
        qrIntervalSeconds: 30,
        status: 'CLOSED',
        startedAt: started,
        expiresAt: closed,
        closedAt: closed,
      })
      .returning();

    const roster = enrolledByCourse.get(course.id) ?? [];
    const recordsToInsert = roster.map((studentId) => {
      seedCounter += 1;
      const targetRate = studentRateById.get(studentId) ?? 0.85;
      // Deterministic hash fraction in [0, 1)
      const pseudo = ((seedCounter * 2654435761) % 1000) / 1000;
      let status: 'PRESENT' | 'LATE' | 'ABSENT' = 'PRESENT';
      let method: 'QR_SCAN' | 'AUTO_ABSENT' = 'QR_SCAN';
      if (pseudo > targetRate) {
        status = 'ABSENT';
        method = 'AUTO_ABSENT';
      } else if (pseudo > targetRate - 0.14) {
        status = 'LATE';
        method = 'QR_SCAN';
      }
      const markedOffsetMin = status === 'LATE' ? 18 : 4;
      return {
        sessionId: sess!.id,
        studentId,
        status,
        method,
        markedAt: new Date(started.getTime() + markedOffsetMin * 60 * 1000),
      };
    });

    if (recordsToInsert.length > 0) {
      await db.insert(attendanceRecords).values(recordsToInsert);
    }
  }

  // 9. One Live ACTIVE session right now (CSC 301) for instant QR demo & scanning
  const now = new Date();
  const activeExpires = new Date(now.getTime() + 90 * 60 * 1000);
  const [activeSess] = await db
    .insert(attendanceSessions)
    .values({
      courseId: courseByCode.get('CSC 301')!.id,
      lecturerId: lecOkafor.id,
      semesterId: currentSem.id,
      title: 'Lecture 5 — Dynamic Quorum & Partitioning',
      venue: 'Turing Hall A',
      sessionDate: now.toISOString().slice(0, 10),
      startTime: now.toTimeString().slice(0, 5),
      durationMinutes: 90,
      lateThresholdMinutes: 20,
      qrIntervalSeconds: 30,
      status: 'ACTIVE',
      startedAt: now,
      expiresAt: activeExpires,
    })
    .returning();

  const initialQr = generateQrToken();
  const [initialTokenRow] = await db
    .insert(qrTokens)
    .values({
      sessionId: activeSess!.id,
      tokenHash: initialQr.tokenHash,
      tokenPrefix: initialQr.tokenPrefix,
      issuedAt: now,
      expiresAt: new Date(now.getTime() + 30 * 1000),
      isRevoked: false,
    })
    .returning();

  // Pre-register 3 students in active session so live monitor shows active arrivals
  const cscRoster = enrolledByCourse.get(courseByCode.get('CSC 301')!.id) ?? [];
  const earlyArrivals = cscRoster.slice(1, 4);
  if (earlyArrivals.length > 0) {
    await db.insert(attendanceRecords).values(
      earlyArrivals.map((stId, i) => ({
        sessionId: activeSess!.id,
        studentId: stId,
        status: 'PRESENT' as const,
        method: 'QR_SCAN' as const,
        qrTokenId: initialTokenRow!.id,
        markedAt: new Date(now.getTime() - (3 - i) * 60 * 1000),
      }))
    );
  }

  // 10. Initial Audit Logs
  await db.insert(auditLogs).values([
    {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      actorRole: 'ADMIN',
      action: 'SYSTEM_INITIALIZED',
      entityType: 'SYSTEM',
      entityId: 'default',
      newValue: { departments: 3, courses: 7, students: 18, lecturers: 4 },
      reason: 'Initial academic year 2026/2027 dataset configured',
    },
    {
      actorUserId: lecturerUsers[0]!.id,
      actorEmail: lecturerUsers[0]!.email,
      actorRole: 'LECTURER',
      action: 'SESSION_CREATED',
      entityType: 'ATTENDANCE_SESSION',
      entityId: String(activeSess!.id),
      newValue: { course: 'CSC 301', title: activeSess!.title, status: 'ACTIVE' },
      reason: 'Started scheduled lecture attendance session',
    },
    {
      actorUserId: hodRows[0]!.id,
      actorEmail: hodRows[0]!.email,
      actorRole: 'HOD',
      action: 'THRESHOLD_REVIEWED',
      entityType: 'DEPARTMENT',
      entityId: String(csc.id),
      newValue: { lowAttendanceThresholdPercent: 75 },
      reason: 'Departmental attendance compliance baseline confirmed',
    },
  ]);

  // Keep variable referenced cleanly
  void eq;

  return true;
}
