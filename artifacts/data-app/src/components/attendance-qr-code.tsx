import { useEffect, useRef, useState, type RefObject } from "react";
import QRCode from "qrcode";

/** Local rendering only: attendance tokens never go to an external QR service. */
export function AttendanceQrCode({
  url,
  canvasRef,
  width = 220,
  margin = 1,
  onReady,
}: {
  url: string;
  canvasRef?: RefObject<HTMLCanvasElement | null>;
  width?: number;
  margin?: number;
  onReady?: (ready: boolean) => void;
}) {
  const internalRef = useRef<HTMLCanvasElement>(null);
  const ref = canvasRef || internalRef;
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setError(false);
    onReady?.(false);
    if (ref.current)
      QRCode.toCanvas(ref.current, url, {
        width,
        margin,
        errorCorrectionLevel: "M",
      })
        .then(() => {
          if (active) onReady?.(true);
        })
        .catch(() => {
          if (active) {
            setError(true);
            onReady?.(false);
          }
        });
    return () => {
      active = false;
    };
  }, [url, width, margin, ref, onReady]);
  return (
    <div className="flex flex-col items-center gap-2">
      <canvas
        ref={ref}
        aria-label="Attendance QR code"
        className="rounded-md border bg-white p-2 max-w-full"
      />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          QR rendering failed. Use the attendance link below.
        </p>
      )}
      <p className="text-[10px] text-muted-foreground break-all text-center max-w-[300px]">
        {url}
      </p>
    </div>
  );
}
