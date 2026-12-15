import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import {
  Camera,
  CameraOff,
  Flashlight,
  FlashlightOff,
  HelpCircle,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: {
      new (options?: { formats?: string[] }): NativeBarcodeDetector;
      getSupportedFormats?: () => Promise<string[]>;
    };
  }
}

interface BarcodeScannerProps {
  onDetected: (barcode: string) => void;
  active?: boolean;
  compact?: boolean;
  onManualFocusRequested?: () => void;
}

const SUPPORTED_ZXING_FORMATS = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.QR_CODE,
];

const SUPPORTED_DETECTOR_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'qr_code',
];

export const BarcodeScanner: React.FC<BarcodeScannerProps> = ({
  onDetected,
  active = true,
  compact = false,
  onManualFocusRequested,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  const [status, setStatus] = useState<
    'idle' | 'starting' | 'ready' | 'insecure' | 'denied' | 'error'
  >('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [focusFlash, setFocusFlash] = useState<{ x: number; y: number } | null>(null);
  const [engineLabel, setEngineLabel] = useState<'native' | 'zxing'>('zxing');

  const emitScan = useCallback((rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;
    const now = Date.now();
    // 1.2s duplicate debounce for same barcode
    if (lastScanRef.current.code === code && now - lastScanRef.current.at < 1200) {
      return;
    }
    lastScanRef.current = { code, at: now };
    onDetectedRef.current(code);
  }, []);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const startCamera = useCallback(async () => {
    if (!active) return;

    if (!window.isSecureContext) {
      setStatus('insecure');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error');
      setErrorMsg('This browser does not expose camera access.');
      return;
    }

    setStatus('starting');
    setErrorMsg('');
    stopStream();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });

      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();

      const track = stream.getVideoTracks()[0];
      if (track && typeof track.getCapabilities === 'function') {
        const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
        setTorchSupported(Boolean(caps.torch));
      }

      setStatus('ready');
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setStatus('denied');
      } else {
        setStatus('error');
        setErrorMsg(err instanceof Error ? err.message : 'Unable to initialize back camera.');
      }
    }
  }, [active, stopStream]);

  useEffect(() => {
    if (!active) {
      stopStream();
      setStatus('idle');
      return;
    }
    void startCamera();
    return () => stopStream();
  }, [active, startCamera, stopStream]);

  // Decode loop: prefer native BarcodeDetector, fall back to bundled ZXing
  useEffect(() => {
    if (status !== 'ready' || !active) return;
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let timerId: number | null = null;

    const startDecode = async () => {
      if (window.BarcodeDetector) {
        try {
          const supported = window.BarcodeDetector.getSupportedFormats
            ? await window.BarcodeDetector.getSupportedFormats()
            : SUPPORTED_DETECTOR_FORMATS;
          const formats = SUPPORTED_DETECTOR_FORMATS.filter((f) => supported.includes(f));
          if (formats.length > 0) {
            const detector = new window.BarcodeDetector({ formats });
            setEngineLabel('native');
            const tick = async () => {
              if (cancelled || !videoRef.current) return;
              if (videoRef.current.readyState >= 2) {
                try {
                  const codes = await detector.detect(videoRef.current);
                  if (codes.length > 0 && codes[0]?.rawValue) {
                    emitScan(codes[0].rawValue);
                  }
                } catch {
                  // Frame decode skip
                }
              }
              if (!cancelled) {
                timerId = window.setTimeout(() => void tick(), 110);
              }
            };
            void tick();
            return;
          }
        } catch {
          // Fall through to ZXing
        }
      }

      setEngineLabel('zxing');
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_ZXING_FORMATS);
      hints.set(DecodeHintType.TRY_HARDER, true);
      const reader = new BrowserMultiFormatReader(hints);

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      const tickZxing = () => {
        if (cancelled || !videoRef.current || !ctx) return;
        const v = videoRef.current;
        if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
          const w = Math.min(800, v.videoWidth);
          const h = Math.round((v.videoHeight / v.videoWidth) * w);
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          ctx.drawImage(v, 0, 0, w, h);
          try {
            const res = reader.decodeFromCanvas(canvas);
            if (res) {
              emitScan(res.getText());
            }
          } catch {
            // NotFoundException on frames without a barcode
          }
        }
        if (!cancelled) {
          timerId = window.setTimeout(tickZxing, 140);
        }
      };

      tickZxing();
    };

    void startDecode();

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [status, active, emitScan]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleTapToFocus = async (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setFocusFlash({ x: x * 100, y: y * 100 });
    window.setTimeout(() => setFocusFlash(null), 500);

    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({
        advanced: [
          {
            focusMode: 'single-shot',
            pointsOfInterest: [{ x, y }],
          } as unknown as MediaTrackConstraintSet,
        ],
      });
    } catch {
      // Many mobile browsers ignore manual POI constraints silently
    }
  };

  if (status === 'insecure') {
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-4 text-sm text-amber-100">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div className="space-y-2">
            <h3 className="font-semibold text-amber-200">Camera unavailable on HTTP</h3>
            <p className="text-xs leading-relaxed text-amber-200/80">
              Mobile browsers block camera access on plain{' '}
              <code className="font-mono">http://</code> addresses (except localhost). Use manual
              search, a USB/Bluetooth barcode scanner, or enable HTTPS via Cloudflare Tunnel,
              Tailscale HTTPS, or Caddy internal TLS.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {onManualFocusRequested && (
                <button
                  type="button"
                  onClick={onManualFocusRequested}
                  className="min-h-[40px] rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400"
                >
                  Use Manual Entry
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowHelp((v) => !v)}
                className="min-h-[40px] rounded-lg border border-amber-500/40 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/10"
              >
                {showHelp ? 'Hide HTTPS Guide' : 'How to enable HTTPS'}
              </button>
            </div>
            {showHelp && (
              <ul className="list-disc space-y-1 pl-4 text-xs text-amber-100/80">
                <li>
                  Tailscale: run <code className="font-mono">tailscale serve 3000</code> for instant
                  trusted HTTPS.
                </li>
                <li>
                  Cloudflare Tunnel: point a tunnel to{' '}
                  <code className="font-mono">http://localhost:3000</code>.
                </li>
                <li>
                  Caddy LAN TLS: enable internal TLS and install Caddy&apos;s root CA on staff
                  phones.
                </li>
              </ul>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (status === 'denied') {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-950/20 p-4 text-sm">
        <div className="flex items-start gap-3">
          <CameraOff className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
          <div className="space-y-2">
            <h3 className="font-semibold text-rose-200">Camera permission blocked</h3>
            <p className="text-xs text-rose-200/80">
              ShopScan POS needs camera permission to scan product barcodes. You can still type
              barcodes or use a USB/Bluetooth scanner.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void startCamera()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Camera
              </button>
              <button
                type="button"
                onClick={() => setShowHelp((v) => !v)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                How to enable
              </button>
            </div>
            {showHelp && (
              <p className="text-xs leading-relaxed text-slate-300">
                Android Chrome: tap the lock/tune icon in the address bar → Permissions → Camera →
                Allow, then tap Retry Camera. iOS Safari: Settings → Safari → Camera → Allow.
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 dark:border-slate-800">
      <div
        onClick={handleTapToFocus}
        className={`relative w-full cursor-crosshair overflow-hidden bg-slate-950 ${
          compact ? 'h-44 sm:h-52' : 'h-52 sm:h-64 lg:h-72'
        }`}
      >
        <video ref={videoRef} muted playsInline autoPlay className="h-full w-full object-cover" />

        {/* Scan reticle overlay */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="relative h-28 w-64 max-w-full rounded-xl border border-white/20 shadow-[0_0_0_9999px_rgba(2,6,23,0.42)]">
            <span className="absolute -left-0.5 -top-0.5 h-5 w-5 rounded-tl-lg border-l-2 border-t-2 border-emerald-400" />
            <span className="absolute -right-0.5 -top-0.5 h-5 w-5 rounded-tr-lg border-r-2 border-t-2 border-emerald-400" />
            <span className="absolute -bottom-0.5 -left-0.5 h-5 w-5 rounded-bl-lg border-b-2 border-l-2 border-emerald-400" />
            <span className="absolute -bottom-0.5 -right-0.5 h-5 w-5 rounded-br-lg border-b-2 border-r-2 border-emerald-400" />
            <div className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 bg-emerald-400/75" />
          </div>
        </div>

        {focusFlash && (
          <div
            style={{ left: `${focusFlash.x}%`, top: `${focusFlash.y}%` }}
            className="pointer-events-none absolute h-10 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-emerald-400"
          />
        )}

        {status === 'starting' && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-xs text-slate-300">
            <Camera className="mr-2 h-4 w-4 animate-pulse text-emerald-400" />
            Starting camera…
          </div>
        )}

        {status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/90 p-4 text-center">
            <CameraOff className="h-6 w-6 text-slate-400" />
            <p className="text-xs text-slate-300">{errorMsg || 'Camera unavailable'}</p>
            <button
              type="button"
              onClick={() => void startCamera()}
              className="min-h-[40px] rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
            >
              Retry
            </button>
          </div>
        )}
      </div>

      {/* Scanner toolbar */}
      <div className="flex items-center justify-between border-t border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-300">
        <span className="truncate">
          {status === 'ready'
            ? `Tap frame to focus · ${engineLabel === 'native' ? 'Fast Detector' : 'Offline ZXing'}`
            : 'USB/Bluetooth scanner ready'}
        </span>
        <div className="flex items-center gap-1.5">
          {torchSupported && (
            <button
              type="button"
              onClick={() => void toggleTorch()}
              aria-label={torchOn ? 'Turn flashlight off' : 'Turn flashlight on'}
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                torchOn
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              {torchOn ? (
                <FlashlightOff className="h-3.5 w-3.5" />
              ) : (
                <Flashlight className="h-3.5 w-3.5" />
              )}
              {torchOn ? 'Light On' : 'Torch'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowHelp((v) => !v)}
            aria-label="Scanner tips"
            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            Tips
          </button>
        </div>
      </div>

      {showHelp && (
        <div className="border-t border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-400">
          Hold barcode 12–18 cm from the lens inside the brackets. In dim aisles, turn on Torch or
          tilt slightly to avoid glossy label glare.
        </div>
      )}
    </div>
  );
};
