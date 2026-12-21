import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  QrCode,
  ScanLine,
  Settings,
  Shield,
  UserCircle,
  X,
} from 'lucide-react';
import {
  auth,
  authFetch,
  getPreviewUserId,
  logOut,
  setPreviewUserId,
  signInWithGoogle,
} from './lib/firebase.ts';
import type { NavPage, PreviewAccount, ToastMessage, UserProfile } from './types.ts';
import { LoginView } from './components/LoginView.tsx';
import {
  AdminDashboard,
  HodDashboard,
  LecturerDashboard,
  StudentDashboard,
} from './components/Dashboards.tsx';
import { QrSessionView } from './components/QrSessionView.tsx';
import { QrScannerView } from './components/QrScannerView.tsx';
import { AcademicView } from './components/AcademicView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import {
  AuditLogsView,
  ProfileView,
  SettingsView,
} from './components/AdminSystemViews.tsx';
import { LoadingPanel, ToastStack, formatRoleLabel } from './components/ui.tsx';

export default function App() {
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [actualUser, setActualUser] = useState<UserProfile | null>(null);
  const [activeUser, setActiveUser] = useState<UserProfile | null>(null);
  const [departmentName, setDepartmentName] = useState<string | null>(null);
  const [institutionName, setInstitutionName] = useState('St. Jude University');
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [previewAccounts, setPreviewAccounts] = useState<PreviewAccount[]>([]);
  const [profileLoading, setProfileLoading] = useState(false);

  const [page, setPage] = useState<NavPage>('dashboard');
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const fetchMe = useCallback(async () => {
    setProfileLoading(true);
    setLoginError(null);
    try {
      const res = await authFetch('/api/auth/me');
      const json = await res.json();
      if (!res.ok) {
        setLoginError(json.error ?? 'Unable to load account profile.');
        setActiveUser(null);
        return;
      }
      setActualUser(json.actualUser);
      setActiveUser(json.user);
      setDepartmentName(json.departmentName);
      setInstitutionName(json.institutionName ?? 'St. Jude University');
      setIsPreviewMode(Boolean(json.isPreviewMode));

      if (json.actualUser?.role === 'ADMIN') {
        const pRes = await authFetch('/api/admin/preview-accounts');
        if (pRes.ok) {
          const pJson = await pRes.json();
          setPreviewAccounts(pJson.accounts ?? []);
        }
      } else {
        setPreviewAccounts([]);
      }
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Unable to reach server.');
      setActiveUser(null);
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFbUser(user);
      setAuthReady(true);
      if (user) {
        void fetchMe();
      } else {
        setPreviewUserId(null);
        setActualUser(null);
        setActiveUser(null);
        setPage('dashboard');
      }
    });
    return () => unsub();
  }, [fetchMe]);

  const handleSignIn = async () => {
    setLoginError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setLoginError(msg);
      }
    }
  };

  const handleSignOut = async () => {
    setPreviewUserId(null);
    await logOut();
    setPage('dashboard');
  };

  const handleSwitchPerspective = async (targetUserId: string) => {
    const parsed = Number(targetUserId);
    if (!actualUser || Number.isNaN(parsed)) return;
    setPreviewUserId(parsed === actualUser.id ? null : parsed);
    setPage('dashboard');
    setSelectedSessionId(null);
    await fetchMe();
    const target = previewAccounts.find((a) => a.id === parsed);
    if (target) {
      pushToast(
        'info',
        parsed === actualUser.id
          ? 'Returned to Administrator workspace.'
          : `Viewing as ${target.fullName} (${formatRoleLabel(target.role)}).`
      );
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] p-8 max-w-5xl mx-auto">
        <LoadingPanel label="Initializing Quorum Attendance…" />
      </div>
    );
  }

  if (!fbUser || (!activeUser && !profileLoading)) {
    return <LoginView onSignIn={handleSignIn} error={loginError} />;
  }

  if (!activeUser) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] p-8 max-w-5xl mx-auto">
        <LoadingPanel label="Loading workspace…" />
      </div>
    );
  }

  const role = activeUser.role;
  const navItems: { id: NavPage; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  ];
  if (role === 'ADMIN' || role === 'LECTURER' || role === 'HOD') {
    navItems.push({ id: 'sessions', label: 'Sessions & QR', icon: QrCode });
  }
  if (role === 'STUDENT') {
    navItems.push({ id: 'scanner', label: 'Scan QR Code', icon: ScanLine });
  }
  if (role === 'ADMIN') {
    navItems.push({ id: 'academic', label: 'Academic Setup', icon: BookOpen });
  }
  if (role === 'ADMIN' || role === 'LECTURER' || role === 'HOD') {
    navItems.push({ id: 'reports', label: 'Reports', icon: BarChart3 });
  }
  if (role === 'ADMIN' || role === 'HOD') {
    navItems.push({ id: 'audit', label: 'Audit Logs', icon: ClipboardList });
  }
  if (role === 'ADMIN') {
    navItems.push({ id: 'settings', label: 'Settings', icon: Settings });
  }
  navItems.push({ id: 'profile', label: 'Profile', icon: UserCircle });

  const currentNavLabel = navItems.find((i) => i.id === page)?.label ?? 'Dashboard';

  const handleOpenSession = (sessionId: number) => {
    setSelectedSessionId(sessionId);
    setPage('sessions');
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="px-5 h-16 flex items-center justify-between border-b border-[#E4E7EC]">
        <button
          type="button"
          onClick={() => {
            setPage('dashboard');
            setMobileMenuOpen(false);
          }}
          className="text-base font-semibold text-[#0F172A] tracking-tight whitespace-nowrap cursor-pointer"
        >
          Quorum Attendance
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden text-slate-500 hover:text-slate-900 p-1 cursor-pointer"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = page === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setPage(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[#1E3A5F] text-white'
                  : 'text-[#475467] hover:bg-slate-100 hover:text-[#0F172A]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-[#E4E7EC] space-y-3">
        {actualUser?.role === 'ADMIN' && previewAccounts.length > 1 ? (
          <div>
            <label htmlFor="role-perspective" className="block text-[11px] font-medium text-[#667085] mb-1">
              Test role perspective
            </label>
            <select
              id="role-perspective"
              value={String(getPreviewUserId() ?? actualUser.id)}
              onChange={(e) => void handleSwitchPerspective(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#D0D5DD] rounded-md bg-white text-[#0F172A]"
            >
              {previewAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {formatRoleLabel(acc.role)} — {acc.fullName}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="min-w-0">
            <div className="text-xs font-medium text-[#0F172A] truncate">{activeUser.fullName}</div>
            <div className="text-[11px] text-[#667085] truncate">
              {formatRoleLabel(activeUser.role)}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="p-2 text-[#667085] hover:text-[#0F172A] rounded-md hover:bg-slate-100 cursor-pointer shrink-0"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 bg-white border-r border-[#E4E7EC] shrink-0 sticky top-0 h-screen no-print">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white h-full shadow-xl z-50">
            {renderSidebarContent()}
          </aside>
        </div>
      ) : null}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-[#E4E7EC] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-20 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-[#475467] hover:text-[#0F172A] cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-[#667085] truncate">
              <span>{institutionName}</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="font-medium text-[#0F172A]">{currentNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {isPreviewMode ? (
              <button
                type="button"
                onClick={() => actualUser && void handleSwitchPerspective(String(actualUser.id))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1E3A5F] bg-[#EFF4FA] rounded-md hover:bg-[#E1EAF4] cursor-pointer whitespace-nowrap"
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Exit {formatRoleLabel(role)} view</span>
              </button>
            ) : (
              <span className="hidden sm:inline text-xs text-[#667085] whitespace-nowrap">
                {formatRoleLabel(role)}
              </span>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {page === 'dashboard' && role === 'ADMIN' ? (
            <AdminDashboard onNavigate={setPage} />
          ) : null}
          {page === 'dashboard' && role === 'LECTURER' ? (
            <LecturerDashboard onOpenSession={handleOpenSession} onNavigate={setPage} />
          ) : null}
          {page === 'dashboard' && role === 'STUDENT' ? (
            <StudentDashboard onNavigate={setPage} />
          ) : null}
          {page === 'dashboard' && role === 'HOD' ? (
            <HodDashboard onNavigate={setPage} />
          ) : null}

          {page === 'sessions' && (role === 'ADMIN' || role === 'LECTURER' || role === 'HOD') ? (
            <QrSessionView
              role={role}
              initialSessionId={selectedSessionId}
              onClearInitialSession={() => setSelectedSessionId(null)}
              onToast={pushToast}
            />
          ) : null}

          {page === 'scanner' && role === 'STUDENT' ? (
            <QrScannerView
              onRecorded={() => pushToast('success', 'Attendance saved to PostgreSQL.')}
            />
          ) : null}

          {page === 'academic' && role === 'ADMIN' ? (
            <AcademicView onToast={pushToast} />
          ) : null}

          {page === 'reports' && (role === 'ADMIN' || role === 'LECTURER' || role === 'HOD') ? (
            <ReportsView
              role={role}
              institutionName={institutionName}
              onToast={pushToast}
            />
          ) : null}

          {page === 'audit' && (role === 'ADMIN' || role === 'HOD') ? (
            <AuditLogsView />
          ) : null}

          {page === 'settings' && role === 'ADMIN' ? (
            <SettingsView onToast={pushToast} onSettingsUpdated={() => void fetchMe()} />
          ) : null}

          {page === 'profile' ? (
            <ProfileView
              user={activeUser}
              departmentName={departmentName}
              onToast={pushToast}
              onUpdated={() => void fetchMe()}
            />
          ) : null}
        </main>
      </div>

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
