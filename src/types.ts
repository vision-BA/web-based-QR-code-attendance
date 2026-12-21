export type UserRole = 'ADMIN' | 'LECTURER' | 'STUDENT' | 'HOD';

export interface UserProfile {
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

export interface PreviewAccount {
  id: number;
  email: string;
  fullName: string;
  role: UserRole;
  departmentName: string | null;
  departmentCode: string | null;
}

export interface Department {
  id: number;
  code: string;
  name: string;
  description: string | null;
  hodEmail: string | null;
  studentCount?: number;
  courseCount?: number;
  lecturerCount?: number;
}

export interface AcademicYear {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

export interface Semester {
  id: number;
  academicYearId: number;
  name: string;
  termNumber: number;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

export interface Course {
  id: number;
  code: string;
  title: string;
  description: string | null;
  credits: number;
  departmentId: number;
  departmentCode: string;
  departmentName: string;
  semesterId: number;
  semesterName: string;
  isActive: boolean;
  enrolledCount: number;
  lecturers: { lecturerId: number; lecturerName: string }[];
}

export interface SessionSummary {
  id: number;
  courseId: number;
  courseCode: string;
  courseTitle: string;
  departmentCode?: string;
  lecturerId: number;
  lecturerName?: string;
  semesterId: number;
  title: string;
  venue: string | null;
  sessionDate: string;
  startTime: string;
  durationMinutes: number;
  lateThresholdMinutes: number;
  qrIntervalSeconds: number;
  status: 'DRAFT' | 'ACTIVE' | 'CLOSED' | 'EXPIRED';
  startedAt: string | null;
  expiresAt: string | null;
  closedAt: string | null;
  enrolledCount: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  attendanceRate: number;
}

export interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
}

export type NavPage =
  | 'dashboard'
  | 'sessions'
  | 'scanner'
  | 'academic'
  | 'reports'
  | 'audit'
  | 'settings'
  | 'profile';
