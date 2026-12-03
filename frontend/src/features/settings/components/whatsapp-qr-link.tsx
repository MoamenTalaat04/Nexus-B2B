"use client";

import { useEffect, useState } from "react";
import { Loader2, QrCode, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError, api } from "@/lib/api";

interface WhatsAppQrOut {
  status: string; // STARTING | SCAN_QR_CODE | WORKING | FAILED | UNAVAILABLE
  qr_data_url?: string | null;
  waha_available: boolean;
  error?: string | null;
}

/**
 * Links a WhatsApp number by QR code (Linked Devices). Polls GET /channels/whatsapp/qr every 3 seconds while
 * mounted; the backend saves the connection as soon as the phone scans the code, then `onLinked` runs.
 * Shared by the setup wizard and Settings → Link your WhatsApp.
 */
export function WhatsAppQrLink({ onLinked }: { onLinked: () => void }) {
  const [status, setStatus] = useState("STARTING");
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const res = await api.get<WhatsAppQrOut>("/channels/whatsapp/qr");
        if (cancelled) return;
        setStatus(res.status);
        setImage(res.qr_data_url ?? null);
        setError(res.error ?? null);
        if (res.status === "WORKING") {
          onLinked();
          return;
        }
        if (res.waha_available && res.status !== "FAILED") {
          timer = setTimeout(() => void poll(), 3000);
        }
      } catch (err) {
        if (cancelled) return;
        setStatus("UNAVAILABLE");
        setError(
          err instanceof ApiError ? err.message : "Could not load the QR code.",
        );
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [attempt, onLinked]);

  const unavailable = status === "UNAVAILABLE" || status === "FAILED";

  return (
    <div className="flex items-center gap-4 rounded-xl border border-border/80 bg-surface/60 p-4 dark:border-[#223D27]">
      <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-emerald-500/50 bg-white p-1.5 text-emerald-700">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt="WhatsApp QR Code"
            className="size-full object-contain"
          />
        ) : unavailable ? (
          <QrCode className="size-12 opacity-60" />
        ) : (
          <Loader2 className="size-8 animate-spin text-emerald-600" />
        )}
      </div>
      <div className="space-y-1 text-xs text-muted-foreground">
        <p className="font-semibold text-foreground">Link your WhatsApp</p>
        <p>1. Open WhatsApp on your phone.</p>
        <p>2. Tap Menu &gt; Linked Devices &gt; Link a device.</p>
        <p>3. Scan this QR code ({status.replace(/_/g, " ").toLowerCase()}).</p>
        {unavailable && (
          <div className="space-y-1.5 pt-1">
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              The QR code is not available right now. Try again, or link your WhatsApp later from Settings.
            </p>
            {error && <p className="text-[10px] text-muted-foreground">{error}</p>}
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                setStatus("STARTING");
                setError(null);
                setAttempt((n) => n + 1);
              }}
            >
              <RefreshCw className="mr-1 size-3" />
              Try again
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
