import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, CameraOff, CheckCircle2, AlertTriangle, ArrowRight } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatDateTime } from './ui.tsx';

interface ScanResult {
  success: boolean;
  code?: string;
  message: string;
  record?: {
    courseCode: string;
    courseTitle: string;
    sessionTitle: string;
    venue: string | null;
    status: string;
    markedAt: string;
  };
}

export function QrScannerView({
  onRecorded,
}: {
  onRecorded?: () => void;
}) {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const submittingRef = useRef(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualToken, setManualToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);

  const stopCamera = async () => {
    try {
      if (scannerRef.current && scannerRef.current.isScanning) {
        await scannerRef.current.stop();
      }
      if (scannerRef.current) {
        scannerRef.current.clear();
      }
    } catch {
      // Ignore cleanup errors when camera is already stopped
    } finally {
      scannerRef.current = null;
      setCameraActive(false);
    }
  };

  useEffect(() => {
    return () => {
      void stopCamera();
    };
  }, []);

  const submitQrPayload = async (payload: string) => {
    if (!payload.trim() || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setResult(null);
    try {
      const res = await authFetch('/api/attendance/scan', {
        method: 'POST',
        body: JSON.stringify({ qrPayload: payload.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResult({
          success: false,
          code: data.code ?? 'ERROR',
          message: data.error ?? 'Attendance registration failed.',
        });
      } else {
        setResult({
          success: true,
          message: data.message,
          record: data.record,
        });
        setManualToken('');
        onRecorded?.();
      }
    } catch {
      setResult({
        success: false,
        code: 'NETWORK_ERROR',
        message: 'Could not communicate with the server. Check your connection and try again.',
      });
    } finally {
      setSubmitting(false);
      setTimeout(() => {
        submittingRef.current = false;
      }, 800);
    }
  };

  const startCamera = async () => {
    setCameraError(null);
    setResult(null);
    try {
      await stopCamera();
      const html5Qr = new Html5Qrcode('quorum-qr-reader');
      scannerRef.current = html5Qr;
      await html5Qr.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (decodedText) => {
          void (async () => {
            await stopCamera();
            await submitQrPayload(decodedText);
          })();
        },
        () => {
          // Frame decode misses are normal while searching for QR
        }
      );
      setCameraActive(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to access camera.';
      setCameraError(
        msg.toLowerCase().includes('permission')
          ? 'Camera permission was denied. Allow camera access in your browser settings or enter the session code below.'
          : 'No active camera stream could be started on this device. You can paste the dynamic QR code value below.'
      );
      setCameraActive(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">Scan lecture QR code</h2>
        <p className="mt-1 text-sm text-[#475467]">
          Point your smartphone camera at the dynamic QR code displayed on the lecture hall screen. Attendance is validated immediately on the server.
        </p>
      </div>

      <div className="bg-white border border-[#E4E7EC] rounded-lg p-6">
        <div
          id="quorum-qr-reader"
          className={`w-full overflow-hidden rounded-md bg-slate-950 ${
            cameraActive ? 'min-h-[280px]' : 'hidden'
          }`}
        />

        {!cameraActive ? (
          <div className="border border-dashed border-[#D0D5DD] rounded-md bg-[#F9FAFB] px-6 py-10 text-center">
            <Camera className="w-8 h-8 text-[#1E3A5F] mx-auto" />
            <div className="mt-3 text-sm font-medium text-[#0F172A]">Ready to scan</div>
            <p className="mt-1 text-xs text-[#667085] max-w-xs mx-auto">
              Your browser will request permission to use your camera. QR tokens refresh every 30 seconds.
            </p>
            <button
              type="button"
              onClick={startCamera}
              disabled={submitting}
              className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md transition-colors cursor-pointer min-h-[44px]"
            >
              <Camera className="w-4 h-4" />
              <span>Open camera scanner</span>
            </button>
          </div>
        ) : (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={stopCamera}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#344054] bg-white border border-[#D0D5DD] rounded-md hover:bg-slate-50 cursor-pointer min-h-[44px]"
            >
              <CameraOff className="w-4 h-4" />
              <span>Stop camera</span>
            </button>
          </div>
        )}

        {cameraError ? (
          <div className="mt-4 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
            {cameraError}
          </div>
        ) : null}

        {result ? (
          <div
            className={`mt-5 rounded-md border px-5 py-4 ${
              result.success
                ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#14532D]'
                : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
            }`}
          >
            <div className="flex items-start gap-3">
              {result.success ? (
                <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-sm">
                  {result.success ? 'Attendance confirmed' : 'Registration rejected'}
                </div>
                <p className="mt-1 text-sm">{result.message}</p>
                {result.record ? (
                  <div className="mt-3 pt-3 border-t border-[#BBF7D0] text-xs space-y-1 font-mono tabular-nums">
                    <div>
                      Course: {result.record.courseCode} — {result.record.courseTitle}
                    </div>
                    <div>Session: {result.record.sessionTitle}</div>
                    <div>
                      Status: {result.record.status} · Recorded {formatDateTime(result.record.markedAt)}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitQrPayload(manualToken);
        }}
        className="bg-white border border-[#E4E7EC] rounded-lg p-6"
      >
        <label htmlFor="manual-qr" className="block text-sm font-medium text-[#0F172A]">
          Manual QR token entry
        </label>
        <p className="mt-1 text-xs text-[#667085]">
          On a desktop without a camera, paste the scanned payload (<span className="font-mono">quorum://attend?s=…&amp;t=…</span>) to verify server-side token validation.
        </p>
        <div className="mt-3 flex flex-col sm:flex-row gap-3">
          <input
            id="manual-qr"
            type="text"
            value={manualToken}
            onChange={(e) => setManualToken(e.target.value)}
            placeholder="Paste dynamic QR code payload"
            className="flex-1 px-3.5 py-2.5 text-sm font-mono border border-[#D0D5DD] rounded-md bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 focus:border-[#1E3A5F] min-h-[44px]"
          />
          <button
            type="submit"
            disabled={submitting || !manualToken.trim()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#152B47] rounded-md transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <span>{submitting ? 'Verifying…' : 'Submit attendance'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
