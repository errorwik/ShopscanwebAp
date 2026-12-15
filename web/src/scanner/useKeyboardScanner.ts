import { useEffect, useRef } from 'react';

/**
 * Captures rapid key bursts emitted by USB or Bluetooth HID barcode scanners
 * ending with Enter, without hijacking normal user typing inside form inputs.
 */
export function useKeyboardScanner(onScan: (barcode: string) => void, enabled = true): void {
  const bufferRef = useRef('');
  const lastKeyTimeRef = useRef(0);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const now = performance.now();
      const delta = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;

      // Reset buffer if gap exceeds typical hardware scanner burst speed
      if (delta > 65) {
        bufferRef.current = '';
      }

      if (e.key === 'Enter') {
        const code = bufferRef.current.trim();
        bufferRef.current = '';
        if (code.length >= 4 && /^[A-Za-z0-9\-_.]+$/.test(code)) {
          if (isEditable && target instanceof HTMLInputElement) {
            // Only intercept inside an input if this was clearly a fast scanner burst
            if (delta <= 65) {
              e.preventDefault();
              onScanRef.current(code);
            }
          } else if (!isEditable) {
            e.preventDefault();
            onScanRef.current(code);
          }
        }
        return;
      }

      if (e.key.length === 1) {
        if (!isEditable || delta <= 65) {
          bufferRef.current += e.key;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled]);
}
