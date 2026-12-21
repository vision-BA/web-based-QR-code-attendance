# Quorum Attendance — Technical Architecture & API Reference

## 1. Architecture Overview
- **Frontend**: React 19, Vite, TypeScript, Tailwind CSS v4, Recharts, Lucide Icons, `html5-qrcode`, `jsPDF` + `jspdf-autotable`.
- **Backend**: Node.js, Express, TypeScript (`server.ts`), Helmet security headers, `express-rate-limit`, Zod input validation, ExcelJS (`exceljs`), `qrcode`.
- **Database**: PostgreSQL (Cloud SQL) via Drizzle ORM (`src/db/schema.ts`, `src/db/index.ts`).
- **Authentication**: Firebase Google Sign-In verified cryptographically on every backend request via `firebase-admin` `verifyIdToken()` + atomic PostgreSQL user synchronization.

## 2. Database Schema (14 Normalized Tables)
1. `departments` (`id`, `code` UNIQUE, `name`, `description`, `hod_email`)
2. `users` (`id`, `uid` UNIQUE, `email` UNIQUE, `full_name`, `role` ENUM, `department_id` FK, `is_active`, `password_hash`)
3. `students` (`id`, `user_id` UNIQUE FK, `student_number` UNIQUE, `department_id` FK, `program`, `year_of_study`)
4. `lecturers` (`id`, `user_id` UNIQUE FK, `staff_number` UNIQUE, `department_id` FK, `title`, `office_location`)
5. `academic_years` (`id`, `name` UNIQUE, `start_date`, `end_date`, `is_current`)
6. `semesters` (`id`, `academic_year_id` FK, `name`, `term_number`, `is_current`, UNIQUE `(academic_year_id, term_number)`)
7. `courses` (`id`, `code` UNIQUE, `title`, `credits`, `department_id` FK, `semester_id` FK)
8. `enrollments` (`id`, `student_id` FK, `course_id` FK, `semester_id` FK, UNIQUE `(student_id, course_id, semester_id)`)
9. `lecturer_assignments` (`id`, `lecturer_id` FK, `course_id` FK, `semester_id` FK, UNIQUE `(lecturer_id, course_id, semester_id)`)
10. `attendance_sessions` (`id`, `course_id` FK, `lecturer_id` FK, `semester_id` FK, `status` ENUM, `duration_minutes`, `late_threshold_minutes`, `qr_interval_seconds`, `started_at`, `expires_at`, `closed_at`)
11. `qr_tokens` (`id`, `session_id` FK, `token_hash` UNIQUE SHA-256, `token_prefix`, `issued_at`, `expires_at`, `is_revoked`)
12. `attendance_records` (`id`, `session_id` FK, `student_id` FK, `status` ENUM, `method` ENUM, `qr_token_id` FK, `corrected_by_user_id` FK, `correction_reason`, UNIQUE `(session_id, student_id)`)
13. `audit_logs` (`id`, `actor_user_id`, `actor_email`, `actor_role`, `action`, `entity_type`, `entity_id`, `previous_value` JSONB, `new_value` JSONB, `reason`, `ip_address`)
14. `system_settings` (`id`, `setting_key` UNIQUE, `institution_name`, `default_session_duration_minutes`, `default_late_threshold_minutes`, `default_qr_refresh_seconds`, `low_attendance_threshold_percent`)

```
departments 1──* users 1──0..1 students 1──* enrollments *──1 courses
     │               │                             │              │
     │               └──0..1 lecturers 1──* lecturer_assignments ─┤
     │                                             │              │
     └──────────────────── 1──* courses ───────────┴──* attendance_sessions 1──* qr_tokens
                                                                  │
                                                                  └──* attendance_records *──1 students
```

## 3. REST API Endpoints
- **Auth & Profile**: `GET /api/auth/me`, `PATCH /api/auth/profile`, `POST /api/auth/change-password`, `GET /api/admin/preview-accounts`
- **Dashboards**: `GET /api/dashboard/admin`, `GET /api/dashboard/lecturer`, `GET /api/dashboard/student`, `GET /api/dashboard/hod`
- **Academic Management**: `GET/POST/PATCH/DELETE /api/departments`, `GET/POST/PATCH /api/users`, `GET /api/students`, `GET /api/lecturers`, `GET/POST /api/academic-years`, `GET/POST /api/semesters`, `GET/POST/PATCH/DELETE /api/courses`, `GET/POST/DELETE /api/enrollments`, `GET/POST/DELETE /api/lecturer-assignments`
- **Sessions & Dynamic QR**: `GET/POST /api/sessions`, `GET /api/sessions/:id`, `POST /api/sessions/:id/activate`, `POST /api/sessions/:id/close`, `GET /api/sessions/:id/qr`, `POST /api/attendance/scan`, `PATCH /api/attendance/:recordId/correct`, `POST /api/sessions/:id/manual-mark`
- **Reports & Exports**: `GET /api/reports/attendance`, `GET /api/reports/export/csv`, `GET /api/reports/export/xlsx`
- **Administration**: `GET /api/audit-logs`, `GET/PATCH /api/settings`, `GET /api/admin/backup`

## 4. Database Backup Procedure
Administrators can export a consistent point-in-time JSON snapshot directly from **Settings → Download backup snapshot** (`GET /api/admin/backup`), which is restricted to the actual `ADMIN` role and recorded in `audit_logs`. For automated infrastructure backups, configure scheduled Cloud SQL backups in Google Cloud Console.
