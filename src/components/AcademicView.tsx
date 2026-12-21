import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, UserCheck, UserX } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AcademicYear, Course, Department, Semester } from '../types.ts';
import { LoadingPanel, ModalShell, StatusText, formatRoleLabel } from './ui.tsx';

type Tab = 'courses' | 'departments' | 'users' | 'enrollments' | 'assignments' | 'calendar';

interface UserRow {
  id: number;
  email: string;
  fullName: string;
  role: string;
  departmentName: string | null;
  departmentCode: string | null;
  isActive: boolean;
  studentNumber: string | null;
  staffNumber: string | null;
}

interface LookupStudent {
  id: number;
  studentNumber: string;
  fullName: string;
  departmentCode: string;
}

interface LookupLecturer {
  id: number;
  staffNumber: string;
  fullName: string;
  departmentCode: string;
}

interface EnrollmentRow {
  id: number;
  studentNumber: string;
  studentName: string;
  courseCode: string;
  courseTitle: string;
  semesterName: string;
}

interface AssignmentRow {
  id: number;
  staffNumber: string;
  lecturerName: string;
  courseCode: string;
  courseTitle: string;
  semesterName: string;
}

export function AcademicView({
  onToast,
}: {
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('courses');
  const [loading, setLoading] = useState(true);

  const [departments, setDepartments] = useState<Department[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [usersList, setUsersList] = useState<UserRow[]>([]);
  const [students, setStudents] = useState<LookupStudent[]>([]);
  const [lecturers, setLecturers] = useState<LookupLecturer[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRow[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);

  const [modalType, setModalType] = useState<null | 'dept' | 'course' | 'user' | 'enroll' | 'assign' | 'year' | 'semester'>(null);
  const [submitting, setSubmitting] = useState(false);

  // Forms
  const [deptForm, setDeptForm] = useState({ code: '', name: '', description: '', hodEmail: '' });
  const [courseForm, setCourseForm] = useState({ code: '', title: '', credits: '3', departmentId: '', semesterId: '' });
  const [userForm, setUserForm] = useState({
    fullName: '',
    email: '',
    role: 'STUDENT',
    departmentId: '',
    program: 'BSc Computer Science',
    yearOfStudy: '1',
    title: 'Lecturer',
  });
  const [enrollForm, setEnrollForm] = useState({ studentId: '', courseId: '', semesterId: '' });
  const [assignForm, setAssignForm] = useState({ lecturerId: '', courseId: '', semesterId: '' });
  const [yearForm, setYearForm] = useState({ name: '', startDate: '2027-09-01', endDate: '2028-06-30', isCurrent: false });
  const [semForm, setSemForm] = useState({ academicYearId: '', name: '', termNumber: '1', startDate: '2027-09-06', endDate: '2027-12-20', isCurrent: false });

  const loadAll = useCallback(async () => {
    try {
      const [dR, cR, uR, sR, lR, yR, eR, aR] = await Promise.all([
        authFetch('/api/departments'),
        authFetch('/api/courses'),
        authFetch('/api/users'),
        authFetch('/api/students'),
        authFetch('/api/lecturers'),
        authFetch('/api/academic-years'),
        authFetch('/api/enrollments'),
        authFetch('/api/lecturer-assignments'),
      ]);
      const [d, c, u, s, l, y, e, a] = await Promise.all([
        dR.json(), cR.json(), uR.json(), sR.json(), lR.json(), yR.json(), eR.json(), aR.json(),
      ]);
      if (dR.ok) setDepartments(d.departments ?? []);
      if (cR.ok) setCourses(c.courses ?? []);
      if (uR.ok) setUsersList(u.users ?? []);
      if (sR.ok) setStudents(s.students ?? []);
      if (lR.ok) setLecturers(l.lecturers ?? []);
      if (yR.ok) {
        setYears(y.academicYears ?? []);
        setSemesters(y.semesters ?? []);
      }
      if (eR.ok) setEnrollments(e.enrollments ?? []);
      if (aR.ok) setAssignments(a.assignments ?? []);
    } catch {
      onToast('error', 'Failed to load academic records.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openModal = (type: typeof modalType) => {
    const defaultDept = departments[0]?.id ? String(departments[0].id) : '';
    const defaultSem = semesters.find((s) => s.isCurrent)?.id ?? semesters[0]?.id;
    const defaultSemStr = defaultSem ? String(defaultSem) : '';
    const defaultYear = years[0]?.id ? String(years[0].id) : '';
    const defaultCourse = courses[0]?.id ? String(courses[0].id) : '';
    const defaultStudent = students[0]?.id ? String(students[0].id) : '';
    const defaultLec = lecturers[0]?.id ? String(lecturers[0].id) : '';

    if (type === 'course') setCourseForm((f) => ({ ...f, departmentId: f.departmentId || defaultDept, semesterId: f.semesterId || defaultSemStr }));
    if (type === 'user') setUserForm((f) => ({ ...f, departmentId: f.departmentId || defaultDept }));
    if (type === 'enroll') setEnrollForm({ studentId: defaultStudent, courseId: defaultCourse, semesterId: defaultSemStr });
    if (type === 'assign') setAssignForm({ lecturerId: defaultLec, courseId: defaultCourse, semesterId: defaultSemStr });
    if (type === 'semester') setSemForm((f) => ({ ...f, academicYearId: f.academicYearId || defaultYear }));
    setModalType(type);
  };

  const postJson = async (url: string, body: unknown, successMsg: string) => {
    setSubmitting(true);
    try {
      const res = await authFetch(url, { method: 'POST', body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) {
        onToast('error', json.error ?? 'Operation failed.');
        return;
      }
      onToast('success', successMsg);
      setModalType(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  };

  const toggleUserActive = async (user: UserRow) => {
    const res = await authFetch(`/api/users/${user.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !user.isActive }),
    });
    const json = await res.json();
    if (!res.ok) {
      onToast('error', json.error ?? 'Failed to update account status.');
      return;
    }
    onToast('success', `${user.fullName} ${!user.isActive ? 'activated' : 'deactivated'}.`);
    await loadAll();
  };

  const deleteRecord = async (url: string, label: string) => {
    const res = await authFetch(url, { method: 'DELETE' });
    const json = await res.json();
    if (!res.ok) {
      onToast('error', json.error ?? `Failed to delete ${label}.`);
      return;
    }
    onToast('success', `${label} removed.`);
    await loadAll();
  };

  if (loading) return <LoadingPanel />;

  const tabs: { id: Tab; label: string }[] = [
    { id: 'courses', label: `Courses (${courses.length})` },
    { id: 'departments', label: `Departments (${departments.length})` },
    { id: 'users', label: `Users (${usersList.length})` },
    { id: 'enrollments', label: `Enrollments (${enrollments.length})` },
    { id: 'assignments', label: `Assignments (${assignments.length})` },
    { id: 'calendar', label: 'Calendar' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">Academic management</h2>
          <p className="mt-1 text-sm text-[#475467]">
            Administer departments, courses, student and lecturer accounts, enrollments, and academic semesters.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {tab === 'courses' ? (
            <button onClick={() => openModal('course')} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap">
              <Plus className="w-4 h-4" /><span>Add course</span>
            </button>
          ) : tab === 'departments' ? (
            <button onClick={() => openModal('dept')} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap">
              <Plus className="w-4 h-4" /><span>Add department</span>
            </button>
          ) : tab === 'users' ? (
            <button onClick={() => openModal('user')} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap">
              <Plus className="w-4 h-4" /><span>Register user</span>
            </button>
          ) : tab === 'enrollments' ? (
            <button onClick={() => openModal('enroll')} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap">
              <Plus className="w-4 h-4" /><span>Enroll student</span>
            </button>
          ) : tab === 'assignments' ? (
            <button onClick={() => openModal('assign')} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap">
              <Plus className="w-4 h-4" /><span>Assign lecturer</span>
            </button>
          ) : (
            <>
              <button onClick={() => openModal('year')} className="px-3.5 py-2 text-sm font-medium text-[#344054] bg-white border border-[#D0D5DD] rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                Add year
              </button>
              <button onClick={() => openModal('semester')} className="px-3.5 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md cursor-pointer whitespace-nowrap">
                Add semester
              </button>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-md w-fit">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              tab === t.id ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475467] hover:text-[#0F172A]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'courses' ? (
        <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                  <th className="px-5 py-3">Course</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Semester</th>
                  <th className="px-4 py-3">Lecturer</th>
                  <th className="px-4 py-3 text-right">Enrolled</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {courses.map((c) => (
                  <tr key={c.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-3">
                      <div className="font-medium text-[#0F172A]">
                        <span className="font-mono text-xs text-[#667085] mr-2">{c.code}</span>
                        {c.title}
                      </div>
                      <div className="text-xs text-[#667085]">{c.credits} credits</div>
                    </td>
                    <td className="px-4 py-3 text-[#475467]">{c.departmentName}</td>
                    <td className="px-4 py-3 text-[#475467]">{c.semesterName}</td>
                    <td className="px-4 py-3 text-[#475467]">
                      {c.lecturers.length > 0 ? c.lecturers.map((l) => l.lecturerName).join(', ') : 'Unassigned'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#475467]">{c.enrolledCount}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        onClick={() => void deleteRecord(`/api/courses/${c.id}`, 'Course')}
                        className="text-slate-400 hover:text-[#B91C1C] cursor-pointer p-1"
                        title="Delete course"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === 'departments' ? (
        <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                  <th className="px-5 py-3">Department</th>
                  <th className="px-4 py-3">HOD Email</th>
                  <th className="px-4 py-3 text-right">Students</th>
                  <th className="px-4 py-3 text-right">Lecturers</th>
                  <th className="px-5 py-3 text-right">Courses</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {departments.map((d) => (
                  <tr key={d.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-3">
                      <div className="font-medium text-[#0F172A]">
                        {d.name} <span className="font-mono text-xs text-[#667085] ml-1.5">{d.code}</span>
                      </div>
                      <div className="text-xs text-[#667085] max-w-lg truncate">{d.description}</div>
                    </td>
                    <td className="px-4 py-3 text-xs font-mono text-[#475467]">{d.hodEmail || '—'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#475467]">{d.studentCount ?? 0}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#475467]">{d.lecturerCount ?? 0}</td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums text-[#475467]">{d.courseCount ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === 'users' ? (
        <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                  <th className="px-5 py-3">Name & Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">ID Number</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Account</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {usersList.map((u) => (
                  <tr key={u.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-3">
                      <div className="font-medium text-[#0F172A]">{u.fullName}</div>
                      <div className="text-xs font-mono text-[#667085]">{u.email}</div>
                    </td>
                    <td className="px-4 py-3 text-[#475467] whitespace-nowrap">{formatRoleLabel(u.role)}</td>
                    <td className="px-4 py-3 text-[#475467]">{u.departmentName || 'Institution-wide'}</td>
                    <td className="px-4 py-3 font-mono text-xs text-[#475467]">{u.studentNumber || u.staffNumber || '—'}</td>
                    <td className="px-4 py-3 text-xs"><StatusText status={u.isActive ? 'ACTIVE' : 'INACTIVE'} /></td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void toggleUserActive(u)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        {u.isActive ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                        <span>{u.isActive ? 'Deactivate' : 'Activate'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === 'enrollments' ? (
        <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                  <th className="px-5 py-3">Student</th>
                  <th className="px-4 py-3">Course</th>
                  <th className="px-4 py-3">Semester</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {enrollments.map((e) => (
                  <tr key={e.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-3">
                      <span className="font-medium text-[#0F172A]">{e.studentName}</span>
                      <span className="font-mono text-xs text-[#667085] ml-2">{e.studentNumber}</span>
                    </td>
                    <td className="px-4 py-3 text-[#475467]">{e.courseCode} — {e.courseTitle}</td>
                    <td className="px-4 py-3 text-[#475467]">{e.semesterName}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        onClick={() => void deleteRecord(`/api/enrollments/${e.id}`, 'Enrollment')}
                        className="text-slate-400 hover:text-[#B91C1C] cursor-pointer p-1"
                        title="Unenroll student"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === 'assignments' ? (
        <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-left text-xs font-medium text-[#667085] bg-[#F9FAFB]">
                  <th className="px-5 py-3">Lecturer</th>
                  <th className="px-4 py-3">Course</th>
                  <th className="px-4 py-3">Semester</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC]">
                {assignments.map((a) => (
                  <tr key={a.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-3">
                      <span className="font-medium text-[#0F172A]">{a.lecturerName}</span>
                      <span className="font-mono text-xs text-[#667085] ml-2">{a.staffNumber}</span>
                    </td>
                    <td className="px-4 py-3 text-[#475467]">{a.courseCode} — {a.courseTitle}</td>
                    <td className="px-4 py-3 text-[#475467]">{a.semesterName}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        onClick={() => void deleteRecord(`/api/lecturer-assignments/${a.id}`, 'Assignment')}
                        className="text-slate-400 hover:text-[#B91C1C] cursor-pointer p-1"
                        title="Remove assignment"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === 'calendar' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E4E7EC] font-semibold text-sm text-[#0F172A]">Academic years</div>
            <div className="divide-y divide-[#E4E7EC]">
              {years.map((y) => (
                <div key={y.id} className="px-5 py-3 flex items-center justify-between text-sm">
                  <div>
                    <div className="font-medium text-[#0F172A]">{y.name}</div>
                    <div className="text-xs font-mono text-[#667085]">{y.startDate} to {y.endDate}</div>
                  </div>
                  {y.isCurrent ? <StatusText status="ACTIVE" /> : <span className="text-xs text-[#667085]">Archived</span>}
                </div>
              ))}
            </div>
          </div>
          <div className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E4E7EC] font-semibold text-sm text-[#0F172A]">Semesters</div>
            <div className="divide-y divide-[#E4E7EC]">
              {semesters.map((s) => (
                <div key={s.id} className="px-5 py-3 flex items-center justify-between text-sm">
                  <div>
                    <div className="font-medium text-[#0F172A]">{s.name} (Term {s.termNumber})</div>
                    <div className="text-xs font-mono text-[#667085]">{s.startDate} to {s.endDate}</div>
                  </div>
                  {s.isCurrent ? <StatusText status="ACTIVE" /> : <span className="text-xs text-[#667085]">Inactive</span>}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* --- Modals --- */}
      <ModalShell open={modalType === 'dept'} title="Add department" onClose={() => setModalType(null)}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void postJson('/api/departments', deptForm, 'Department created.');
          }}
          className="space-y-4"
        >
          <input required placeholder="Code (e.g., MTH)" value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          <input required placeholder="Department name" value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          <input placeholder="HOD email (optional)" type="email" value={deptForm.hodEmail} onChange={(e) => setDeptForm({ ...deptForm, hodEmail: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          <textarea placeholder="Description" rows={2} value={deptForm.description} onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 text-sm border border-[#D0D5DD] rounded-md cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting} className="px-4 py-2 text-sm text-white bg-[#1E3A5F] rounded-md cursor-pointer">Save department</button>
          </div>
        </form>
      </ModalShell>

      <ModalShell open={modalType === 'course'} title="Add course" onClose={() => setModalType(null)}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void postJson('/api/courses', {
              ...courseForm,
              credits: Number(courseForm.credits),
              departmentId: Number(courseForm.departmentId),
              semesterId: Number(courseForm.semesterId),
            }, 'Course created.');
          }}
          className="space-y-4"
        >
          <input required placeholder="Course code (e.g., CSC 402)" value={courseForm.code} onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          <input required placeholder="Course title" value={courseForm.title} onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          <div className="grid grid-cols-2 gap-3">
            <select required value={courseForm.departmentId} onChange={(e) => setCourseForm({ ...courseForm, departmentId: e.target.value })} className="px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select required value={courseForm.semesterId} onChange={(e) => setCourseForm({ ...courseForm, semesterId: e.target.value })} className="px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
              {semesters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <input type="number" min={1} max={12} required value={courseForm.credits} onChange={(e) => setCourseForm({ ...courseForm, credits: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 text-sm border border-[#D0D5DD] rounded-md cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting} className="px-4 py-2 text-sm text-white bg-[#1E3A5F] rounded-md cursor-pointer">Save course</button>
          </div>
        </form>
      </ModalShell>

      <ModalShell open={modalType === 'user'} title="Register university account" onClose={() => setModalType(null)}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void postJson('/api/users', {
              fullName: userForm.fullName,
              email: userForm.email,
              role: userForm.role,
              departmentId: userForm.role === 'ADMIN' ? null : Number(userForm.departmentId),
              program: userForm.program,
              yearOfStudy: Number(userForm.yearOfStudy),
              title: userForm.title,
            }, 'User account registered.');
          }}
          className="space-y-4"
        >
          <input required placeholder="Full name" value={userForm.fullName} onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          <input required type="email" placeholder="University email" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          <div className="grid grid-cols-2 gap-3">
            <select value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value })} className="px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
              <option value="STUDENT">Student</option>
              <option value="LECTURER">Lecturer</option>
              <option value="HOD">Head of Department</option>
              <option value="ADMIN">Administrator</option>
            </select>
            {userForm.role !== 'ADMIN' ? (
              <select required value={userForm.departmentId} onChange={(e) => setUserForm({ ...userForm, departmentId: e.target.value })} className="px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            ) : null}
          </div>
          {userForm.role === 'STUDENT' ? (
            <div className="grid grid-cols-3 gap-3">
              <input className="col-span-2 px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" placeholder="Degree program" value={userForm.program} onChange={(e) => setUserForm({ ...userForm, program: e.target.value })} />
              <input type="number" min={1} max={6} className="px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" value={userForm.yearOfStudy} onChange={(e) => setUserForm({ ...userForm, yearOfStudy: e.target.value })} />
            </div>
          ) : null}
          {userForm.role === 'LECTURER' ? (
            <input className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" placeholder="Academic title (e.g., Senior Lecturer)" value={userForm.title} onChange={(e) => setUserForm({ ...userForm, title: e.target.value })} />
          ) : null}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 text-sm border border-[#D0D5DD] rounded-md cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting} className="px-4 py-2 text-sm text-white bg-[#1E3A5F] rounded-md cursor-pointer">Create account</button>
          </div>
        </form>
      </ModalShell>

      <ModalShell open={modalType === 'enroll'} title="Enroll student in course" onClose={() => setModalType(null)}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void postJson('/api/enrollments', {
              studentId: Number(enrollForm.studentId),
              courseId: Number(enrollForm.courseId),
              semesterId: Number(enrollForm.semesterId),
            }, 'Student enrolled.');
          }}
          className="space-y-4"
        >
          <select required value={enrollForm.studentId} onChange={(e) => setEnrollForm({ ...enrollForm, studentId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
            {students.map((s) => <option key={s.id} value={s.id}>{s.studentNumber} — {s.fullName}</option>)}
          </select>
          <select required value={enrollForm.courseId} onChange={(e) => setEnrollForm({ ...enrollForm, courseId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
            {courses.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.title}</option>)}
          </select>
          <select required value={enrollForm.semesterId} onChange={(e) => setEnrollForm({ ...enrollForm, semesterId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
            {semesters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 text-sm border border-[#D0D5DD] rounded-md cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting} className="px-4 py-2 text-sm text-white bg-[#1E3A5F] rounded-md cursor-pointer">Enroll</button>
          </div>
        </form>
      </ModalShell>

      <ModalShell open={modalType === 'assign'} title="Assign lecturer to course" onClose={() => setModalType(null)}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void postJson('/api/lecturer-assignments', {
              lecturerId: Number(assignForm.lecturerId),
              courseId: Number(assignForm.courseId),
              semesterId: Number(assignForm.semesterId),
            }, 'Lecturer assigned.');
          }}
          className="space-y-4"
        >
          <select required value={assignForm.lecturerId} onChange={(e) => setAssignForm({ ...assignForm, lecturerId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
            {lecturers.map((l) => <option key={l.id} value={l.id}>{l.staffNumber} — {l.fullName}</option>)}
          </select>
          <select required value={assignForm.courseId} onChange={(e) => setAssignForm({ ...assignForm, courseId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
            {courses.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.title}</option>)}
          </select>
          <select required value={assignForm.semesterId} onChange={(e) => setAssignForm({ ...assignForm, semesterId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
            {semesters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 text-sm border border-[#D0D5DD] rounded-md cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting} className="px-4 py-2 text-sm text-white bg-[#1E3A5F] rounded-md cursor-pointer">Assign</button>
          </div>
        </form>
      </ModalShell>

      <ModalShell open={modalType === 'year'} title="Add academic year" onClose={() => setModalType(null)}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void postJson('/api/academic-years', yearForm, 'Academic year added.');
          }}
          className="space-y-4"
        >
          <input required placeholder="Name (e.g., 2027/2028)" value={yearForm.name} onChange={(e) => setYearForm({ ...yearForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          <div className="grid grid-cols-2 gap-3">
            <input required type="date" value={yearForm.startDate} onChange={(e) => setYearForm({ ...yearForm, startDate: e.target.value })} className="px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
            <input required type="date" value={yearForm.endDate} onChange={(e) => setYearForm({ ...yearForm, endDate: e.target.value })} className="px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          </div>
          <label className="flex items-center gap-2 text-sm text-[#344054]">
            <input type="checkbox" checked={yearForm.isCurrent} onChange={(e) => setYearForm({ ...yearForm, isCurrent: e.target.checked })} />
            <span>Set as current academic year</span>
          </label>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 text-sm border border-[#D0D5DD] rounded-md cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting} className="px-4 py-2 text-sm text-white bg-[#1E3A5F] rounded-md cursor-pointer">Save</button>
          </div>
        </form>
      </ModalShell>

      <ModalShell open={modalType === 'semester'} title="Add semester" onClose={() => setModalType(null)}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void postJson('/api/semesters', {
              ...semForm,
              academicYearId: Number(semForm.academicYearId),
              termNumber: Number(semForm.termNumber),
            }, 'Semester added.');
          }}
          className="space-y-4"
        >
          <select required value={semForm.academicYearId} onChange={(e) => setSemForm({ ...semForm, academicYearId: e.target.value })} className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-md bg-white">
            {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
          </select>
          <div className="grid grid-cols-3 gap-3">
            <input required placeholder="Semester name" value={semForm.name} onChange={(e) => setSemForm({ ...semForm, name: e.target.value })} className="col-span-2 px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
            <input required type="number" min={1} max={4} value={semForm.termNumber} onChange={(e) => setSemForm({ ...semForm, termNumber: e.target.value })} className="px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input required type="date" value={semForm.startDate} onChange={(e) => setSemForm({ ...semForm, startDate: e.target.value })} className="px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
            <input required type="date" value={semForm.endDate} onChange={(e) => setSemForm({ ...semForm, endDate: e.target.value })} className="px-3 py-2 text-sm border border-[#D0D5DD] rounded-md" />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 text-sm border border-[#D0D5DD] rounded-md cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting} className="px-4 py-2 text-sm text-white bg-[#1E3A5F] rounded-md cursor-pointer">Save</button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
