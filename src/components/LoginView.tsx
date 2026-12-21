import { useState } from 'react';
import { QrCode, ShieldCheck, BarChart3 } from 'lucide-react';

interface LoginViewProps {
  onSignIn: () => Promise<void>;
  error: string | null;
}

export function LoginView({ onSignIn, error }: LoginViewProps) {
  const [signingIn, setSigningIn] = useState(false);

  const handleLogin = async () => {
    setSigningIn(true);
    try {
      await onSignIn();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] grid grid-cols-1 lg:grid-cols-12 items-stretch">
      <div className="hidden lg:block lg:col-span-6 relative bg-[#1E3A5F] overflow-hidden">
        <img
          src="/src/assets/images/university_lecture_hall_1797844304694.jpg"
          alt="Modern sunlit university lecture hall atrium"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0F172A]/85 via-[#0F172A]/35 to-transparent" />
        <div className="relative h-full flex flex-col justify-between p-12 text-white">
          <div className="text-lg font-semibold tracking-tight">Quorum Attendance</div>
          <div className="max-w-md">
            <h1 className="text-3xl font-semibold leading-tight tracking-tight" style={{ textWrap: 'balance' }}>
              Dynamic QR attendance and institutional reporting for universities.
            </h1>
            <p className="mt-4 text-sm text-slate-200 leading-relaxed">
              Replace paper sign-in sheets with time-limited QR tokens, real-time roster verification, role-based oversight, and exportable compliance reports.
            </p>
          </div>
        </div>
      </div>

      <div className="lg:col-span-6 flex items-center justify-center px-6 py-12 sm:px-12">
        <div className="w-full max-w-md">
          <div className="lg:hidden mb-8">
            <div className="text-xl font-semibold text-[#0F172A] tracking-tight">Quorum Attendance</div>
          </div>

          <h2 className="text-2xl font-semibold text-[#0F172A] tracking-tight">Sign in to your portal</h2>
          <p className="mt-2 text-sm text-[#475467] leading-relaxed">
            Authenticate with your institutional Google account. Access is automatically routed to your assigned Administrator, Lecturer, Student, or Head of Department workspace.
          </p>

          {error ? (
            <div className="mt-5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]">
              {error}
            </div>
          ) : null}

          <button
            type="button"
            onClick={handleLogin}
            disabled={signingIn}
            className="mt-8 w-full flex items-center justify-center gap-3 px-5 py-3 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md transition-colors cursor-pointer disabled:opacity-60 min-h-[46px]"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#FFFFFF"
                d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.24-.92 2.29-1.97 2.99v2.48h3.18c1.86-1.71 2.93-4.24 2.93-7.24 0-.7-.06-1.38-.23-2.15z"
              />
              <path
                fill="#E2E8F0"
                d="M12.17 21c2.65 0 4.88-.88 6.51-2.38l-3.18-2.48c-.88.59-2.01.94-3.33.94-2.56 0-4.73-1.73-5.5-4.06H3.38v2.56C5 18.8 8.33 21 12.17 21z"
              />
              <path
                fill="#CBD5E1"
                d="M6.67 13.02A5.86 5.86 0 0 1 6.36 11c0-.7.11-1.38.31-2.02V6.42H3.38A9.83 9.83 0 0 0 2.33 11c0 1.6.38 3.12 1.05 4.58l3.29-2.56z"
              />
              <path
                fill="#FFFFFF"
                d="M12.17 4.92c1.44 0 2.74.5 3.76 1.47l2.82-2.82C17.04 1.98 14.82 1 12.17 1 8.33 1 5 3.2 3.38 6.42l3.29 2.56c.77-2.33 2.94-4.06 5.5-4.06z"
              />
            </svg>
            <span>{signingIn ? 'Signing in…' : 'Continue with Google'}</span>
          </button>

          <div className="mt-10 pt-8 border-t border-[#E4E7EC] space-y-4">
            <div className="flex items-start gap-3">
              <QrCode className="w-4 h-4 text-[#1E3A5F] mt-0.5 shrink-0" />
              <div>
                <div className="text-sm font-medium text-[#0F172A]">Dynamic rotating QR tokens</div>
                <div className="text-xs text-[#667085] mt-0.5">
                  Cryptographic tokens refresh automatically and expire on session closure.
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-4 h-4 text-[#1E3A5F] mt-0.5 shrink-0" />
              <div>
                <div className="text-sm font-medium text-[#0F172A]">Server-verified enrollment & RBAC</div>
                <div className="text-xs text-[#667085] mt-0.5">
                  Every scan validates identity, course enrollment, duplicate prevention, and audit history.
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <BarChart3 className="w-4 h-4 text-[#1E3A5F] mt-0.5 shrink-0" />
              <div>
                <div className="text-sm font-medium text-[#0F172A]">PDF, Excel, and CSV reporting</div>
                <div className="text-xs text-[#667085] mt-0.5">
                  Departmental trends, absentee identification, and configurable attendance thresholds.
                </div>
              </div>
            </div>
          </div>

          <p className="mt-8 text-xs text-[#667085]">
            Protected institutional system · Authorized university accounts only.
          </p>
        </div>
      </div>
    </div>
  );
}
