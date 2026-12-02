"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  MessageCircle,
  Plus,
  QrCode,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, api } from "@/lib/api";
import type { SequenceStepIn, SettingsOut } from "@/lib/settings-types";
import { cn } from "@/lib/utils";

interface ChannelStatusItem {
  channel: string;
  status: "connected" | "error" | "disconnected" | string;
  provider?: string | null;
  account_label?: string | null;
  auth_mode?: string | null;
  display_phone_number?: string | null;
  last_checked_at?: string | null;
  last_error?: string | null;
}

interface ChannelsListOut {
  items: ChannelStatusItem[];
  webhook_url: string;
}

// WhatsApp is the only messaging channel (Cloud API or a QR-linked device).
type ModalChannel = "whatsapp" | null;

const WHATSAPP_META = {
  title: "WhatsApp",
  description: "Send & receive messages, run AI conversations, and follow up automatically.",
  accentClass: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
};

function WhatsAppIcon() {
  return <MessageCircle className="size-5 text-emerald-600 dark:text-emerald-400" />;
}

export function ChannelsSettingsPanel({
  settings,
  onUpdated,
}: {
  settings: SettingsOut;
  onUpdated: (next: SettingsOut) => void;
}) {
  const [channels, setChannels] = useState<Record<string, ChannelStatusItem>>({});
  const [loadingChannels, setLoadingChannels] = useState(true);
  const [activeModal, setActiveModal] = useState<ModalChannel>(null);

  // Modal fields
  const [waMode, setWaMode] = useState<"qr_linked" | "cloud_api">("qr_linked");
  const [waQrStatus, setWaQrStatus] = useState<string>("IDLE");
  const [waQrImage, setWaQrImage] = useState<string | null>(null);
  const [waQrError, setWaQrError] = useState<string | null>(null);
  const [accountLabel, setAccountLabel] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [wabaId, setWabaId] = useState("");
  const [modalBusy, setModalBusy] = useState(false);

  // Legacy sequence & sandbox state
  const [demoMode, setDemoMode] = useState(settings.demo_mode);
  const [whitelist, setWhitelist] = useState<string[]>(settings.demo_whitelist);
  const [phoneInput, setPhoneInput] = useState("");
  const [steps, setSteps] = useState<SequenceStepIn[]>(
    settings.sequence_steps.length > 0
      ? settings.sequence_steps
      : [{ day_offset: 0, purpose: "first_touch", template: "intro" }],
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadChannels = useCallback(async () => {
    try {
      const res = await api.get<ChannelsListOut>("/channels");
      const map: Record<string, ChannelStatusItem> = {};
      for (const item of res.items) {
        map[item.channel] = item;
      }
      setChannels(map);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load channel connections.");
    } finally {
      setLoadingChannels(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .get<ChannelsListOut>("/channels")
      .then((res) => {
        if (!active) return;
        const map: Record<string, ChannelStatusItem> = {};
        for (const item of res.items) {
          map[item.channel] = item;
        }
        setChannels(map);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : "Could not load channel connections.");
      })
      .finally(() => {
        if (active) setLoadingChannels(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (activeModal !== "whatsapp" || waMode !== "qr_linked") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const pollQr = async () => {
      try {
        const res = await api.get<{
          status: string;
          qr_data_url?: string | null;
          waha_available: boolean;
          error?: string | null;
        }>("/channels/whatsapp/qr");
        if (cancelled) return;
        setWaQrStatus(res.status);
        setWaQrImage(res.qr_data_url ?? null);
        setWaQrError(res.error ?? null);

        if (res.status === "WORKING") {
          setActiveModal(null);
          setMessage("WhatsApp linked via QR Code successfully.");
          void loadChannels();
          return;
        }
        if (res.waha_available) {
          timer = setTimeout(() => void pollQr(), 3000);
        }
      } catch (err) {
        if (!cancelled) {
          setWaQrStatus("UNAVAILABLE");
          setWaQrError(err instanceof ApiError ? err.message : "Could not load QR code.");
        }
      }
    };

    void pollQr();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeModal, waMode, loadChannels]);

  function openModal(ch: ModalChannel) {
    setError(null);
    setMessage(null);
    setAccountLabel("");
    setSecretValue("");
    setPhoneNumberId("");
    setWabaId("");
    setWaMode("qr_linked");
    setWaQrStatus("STARTING");
    setWaQrImage(null);
    setWaQrError(null);
    setActiveModal(ch);
  }

  async function handleAuthorizeSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeModal) return;
    setModalBusy(true);
    setError(null);
    setMessage(null);

    try {
      if (activeModal === "whatsapp" && waMode === "cloud_api") {
        await api.put("/channels/whatsapp", {
          phone_number_id: phoneNumberId.trim(),
          waba_id: wabaId.trim(),
          access_token: secretValue.trim(),
        });
      } else {
        await api.post("/channels/whatsapp/authorize", {
          provider: "whatsapp_qr",
          account_label: accountLabel.trim() || "WhatsApp connected",
          auth_mode: waMode,
          config: {},
          secrets: {},
        });
      }
      setActiveModal(null);
      setMessage("WhatsApp connected successfully.");
      await loadChannels();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Authorization failed.");
    } finally {
      setModalBusy(false);
    }
  }

  async function handleDisconnect() {
    setError(null);
    setMessage(null);
    try {
      await api.delete("/channels/whatsapp");
      setMessage("Disconnected WhatsApp.");
      await loadChannels();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not disconnect channel.");
    }
  }

  function addPhone() {
    const trimmed = phoneInput.trim();
    if (!trimmed) return;
    if (whitelist.length >= 5) {
      setError("WhatsApp test whitelist accepts at most 5 phone numbers.");
      return;
    }
    if (!whitelist.includes(trimmed)) {
      setWhitelist([...whitelist, trimmed]);
    }
    setPhoneInput("");
    setError(null);
  }

  function addFollowupStep() {
    if (steps.length >= 4) return;
    const lastOffset = steps[steps.length - 1]?.day_offset ?? 0;
    setSteps([
      ...steps,
      { day_offset: lastOffset + 3, purpose: "followup", template: "followup" },
    ]);
  }

  function updateStep(index: number, patch: Partial<SequenceStepIn>) {
    setSteps(steps.map((s, idx) => (idx === index ? { ...s, ...patch } : s)));
  }

  function removeStep(index: number) {
    if (index === 0 || steps.length <= 1) return;
    setSteps(steps.filter((_, idx) => idx !== index));
  }

  async function handleSaveSequence(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage(null);
    setError(null);
    setSaving(true);
    try {
      const updated = await api.put<SettingsOut>("/settings", {
        demo_mode: demoMode,
        demo_whitelist: whitelist,
        sequence_steps: steps,
      });
      onUpdated(updated);
      setWhitelist(updated.demo_whitelist);
      setMessage("Outreach sequence and sandbox settings saved.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save channel settings.");
    } finally {
      setSaving(false);
    }
  }

  const renderWhatsAppCard = () => {
    const meta = WHATSAPP_META;
    const conn = channels.whatsapp;
    const isConnected = conn?.status === "connected";

    return (
      <Card
        className={cn(
          "flex flex-col justify-between border-border/80 bg-card transition-colors",
          isConnected && "border-emerald-500/40 dark:border-lime-400/40",
        )}
      >
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className={cn("flex size-9 items-center justify-center rounded-xl", meta.accentClass)}>
                <WhatsAppIcon />
              </div>
              <CardTitle className="text-sm font-bold">{meta.title}</CardTitle>
            </div>
            <Badge
              variant={isConnected ? "default" : "secondary"}
              className={cn(
                "text-[10px]",
                isConnected && "bg-emerald-500/15 text-emerald-700 dark:bg-lime-500/20 dark:text-lime-300",
              )}
            >
              {isConnected ? "Connected" : "Not connected"}
            </Badge>
          </div>
          <CardDescription className="mt-2 text-xs leading-relaxed">{meta.description}</CardDescription>
        </CardHeader>
        <CardContent className="pt-0">
          {isConnected ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-surface/60 px-3 py-2 text-xs dark:border-[#223D27] dark:bg-[#0A140C]/60">
              <span className="truncate font-medium text-foreground">
                {conn?.account_label || conn?.display_phone_number || "Connected"}
              </span>
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                className="text-[11px] font-semibold text-rose-600 hover:underline dark:text-rose-400"
              >
                Disconnect
              </button>
            </div>
          ) : (
            <Button
              type="button"
              onClick={() => openModal("whatsapp")}
              className="w-full justify-center bg-[#122616] text-xs font-semibold text-white hover:bg-[#1B3821] dark:bg-lime-500 dark:text-[#0A140C] dark:hover:bg-lime-400"
            >
              Authorize
              <ExternalLink className="ml-1.5 size-3.5" />
            </Button>
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-6">
      {message && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:bg-red-950/40 dark:text-red-200">
          <AlertTriangle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Layout: Channel Cards + How it works */}
      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <Link2 className="size-4 text-primary dark:text-lime-400" />
              Channels
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Connect WhatsApp so the AI agent can reach out to leads, chat with them, and update their status automatically. WhatsApp is the only channel Nexus sends messages on.
            </p>
          </div>

          {loadingChannels ? (
            <div className="flex min-h-[200px] items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" />
              Loading channels...
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">{renderWhatsAppCard()}</div>
          )}
        </div>

        {/* Right Column: How it works & Lead Lifecycle */}
        <Card className="h-fit border-border/80 bg-surface/60 dark:border-[#223D27] dark:bg-[#0A140C]/55">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-bold">How it works</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="flex items-start gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 font-bold text-emerald-700 dark:text-lime-300">
                1
              </span>
              <div>
                <p className="font-semibold text-foreground">Connect WhatsApp</p>
                <p className="mt-0.5 text-muted-foreground">
                  Scan a QR code with your phone, or use the Meta WhatsApp Cloud API.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 font-bold text-emerald-700 dark:text-lime-300">
                2
              </span>
              <div>
                <p className="font-semibold text-foreground">AI outreach &amp; conversation</p>
                <p className="mt-0.5 text-muted-foreground">
                  The AI agent reaches out to leads on WhatsApp, chats with them, and answers their questions.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 font-bold text-emerald-700 dark:text-lime-300">
                3
              </span>
              <div>
                <p className="font-semibold text-foreground">Automatic classification</p>
                <p className="mt-0.5 text-muted-foreground">
                  Based on the conversation, the lead is updated in your pipeline (Won, Lost, Interested, Request Call).
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-border/80 bg-card p-3 dark:border-[#223D27]">
              <p className="mb-2 text-[11px] font-semibold text-muted-foreground uppercase">
                Example: Lead lifecycle
              </p>
              <div className="flex items-center justify-between gap-2 text-center text-[11px]">
                <div className="rounded-lg border border-border/70 px-2 py-1.5">
                  <p className="font-semibold">New Lead</p>
                </div>
                <span className="text-muted-foreground">→</span>
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 py-1.5">
                  <Bot className="mx-auto mb-0.5 size-3.5 text-emerald-600 dark:text-lime-400" />
                  <p className="font-semibold">AI Chat</p>
                </div>
                <span className="text-muted-foreground">→</span>
                <div className="space-y-1 text-left text-[10px]">
                  <p className="font-semibold text-emerald-600 dark:text-emerald-400">● Won</p>
                  <p className="font-semibold text-rose-600 dark:text-rose-400">● Lost</p>
                  <p className="font-semibold text-amber-600 dark:text-amber-400">● Request Call</p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Outreach Sequence & Sandbox Settings */}
      <form onSubmit={handleSaveSequence}>
        <Card className="border-border/80 bg-card">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Sparkles className="size-4 text-primary dark:text-lime-400" />
                  Outreach Sequence &amp; Sandbox Protection
                </CardTitle>
                <CardDescription>
                  Define follow-up timing and optionally restrict test sends to your Demo Whitelist.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between rounded-xl border border-border/80 bg-surface/50 px-4 py-3 dark:border-[#223D27] dark:bg-[#0A140C]/60">
              <div>
                <p className="text-sm font-medium text-foreground">Demo Mode (Sandbox Whitelist)</p>
                <p className="text-xs text-muted-foreground">
                  When enabled, outbound messages only deliver to whitelisted test numbers.
                </p>
              </div>
              <input
                type="checkbox"
                checked={demoMode}
                onChange={(e) => setDemoMode(e.target.checked)}
                className="size-4 accent-primary"
              />
            </div>

            {demoMode && (
              <div className="space-y-2">
                <Label htmlFor="whitelist-phone">Demo Whitelist (max 5)</Label>
                <div className="flex gap-2">
                  <Input
                    id="whitelist-phone"
                    placeholder="01012345678 or +201012345678"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addPhone();
                      }
                    }}
                  />
                  <Button type="button" variant="outline" onClick={addPhone}>
                    <Plus className="mr-1 size-4" /> Add
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {whitelist.map((phone) => (
                    <Badge key={phone} variant="secondary" className="gap-1.5 px-2.5 py-1">
                      {phone}
                      <button
                        type="button"
                        onClick={() => setWhitelist(whitelist.filter((p) => p !== phone))}
                        aria-label={`Remove ${phone}`}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <X className="size-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2 border-t border-border/60 pt-3 dark:border-[#223D27]">
              <Label>Outreach Sequence Steps</Label>
              {steps.map((step, index) => (
                <div
                  key={`${index}-${step.purpose}`}
                  className="grid items-end gap-3 rounded-xl border border-border/70 bg-surface/40 p-3 sm:grid-cols-[110px_1fr_1fr_auto] dark:border-[#223D27] dark:bg-[#0A140C]/50"
                >
                  <div className="space-y-1">
                    <Label className="text-xs">Day offset</Label>
                    <Input
                      type="number"
                      min={0}
                      max={30}
                      disabled={index === 0}
                      value={step.day_offset}
                      onChange={(e) => updateStep(index, { day_offset: Number(e.target.value) })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Purpose</Label>
                    <Input value={step.purpose} disabled />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Template tag</Label>
                    <Input
                      value={step.template}
                      onChange={(e) => updateStep(index, { template: e.target.value })}
                    />
                  </div>
                  {index > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeStep(index)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              ))}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                {steps.length < 4 ? (
                  <Button type="button" variant="outline" size="sm" onClick={addFollowupStep}>
                    <Plus className="mr-1.5 size-3.5" /> Add Follow-up Step
                  </Button>
                ) : (
                  <span />
                )}
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : "Save Channel Settings"}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </form>

      {/* Authorization Pop-up Modal */}
      {activeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl dark:border-[#223D27]">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <WhatsAppIcon />
                <h3 className="text-base font-bold text-foreground">Authorize WhatsApp</h3>
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={() => setActiveModal(null)}>
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={handleAuthorizeSubmit} className="space-y-4">
              {activeModal === "whatsapp" && (
                <>
                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-surface-secondary p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setWaMode("qr_linked")}
                      className={cn(
                        "rounded-lg py-1.5 font-semibold transition-colors",
                        waMode === "qr_linked" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
                      )}
                    >
                      QR Linked Devices
                    </button>
                    <button
                      type="button"
                      onClick={() => setWaMode("cloud_api")}
                      className={cn(
                        "rounded-lg py-1.5 font-semibold transition-colors",
                        waMode === "cloud_api" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
                      )}
                    >
                      Meta Cloud API
                    </button>
                  </div>

                  {waMode === "qr_linked" ? (
                    <div className="space-y-3">
                      <div className="flex items-center gap-4 rounded-xl border border-border/80 bg-surface/60 p-4 dark:border-[#223D27]">
                        <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-emerald-500/50 bg-white p-1.5 text-emerald-700">
                          {waQrImage ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={waQrImage} alt="WhatsApp QR Code" className="size-full object-contain" />
                          ) : waQrStatus === "STARTING" || waQrStatus === "SCAN_QR_CODE" ? (
                            <Loader2 className="size-8 animate-spin text-emerald-600" />
                          ) : (
                            <QrCode className="size-12 opacity-60" />
                          )}
                        </div>
                        <div className="space-y-1 text-xs text-muted-foreground">
                          <p className="font-semibold text-foreground">Connect your WhatsApp account</p>
                          <p>1. Open WhatsApp on your phone.</p>
                          <p>2. Tap Menu &gt; Linked Devices.</p>
                          <p>3. Scan the QR code ({waQrStatus.replace(/_/g, " ")}).</p>
                          {waQrError && (
                            <p className="pt-1 text-[11px] text-amber-600 dark:text-amber-400">{waQrError}</p>
                          )}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="wa-phone">Fallback / Label Number (optional if scanning QR)</Label>
                        <Input
                          id="wa-phone"
                          placeholder="+20 128 995 8192"
                          value={accountLabel}
                          onChange={(e) => setAccountLabel(e.target.value)}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="wa-pnid">Phone Number ID *</Label>
                        <Input
                          id="wa-pnid"
                          required
                          placeholder="109876543210987"
                          value={phoneNumberId}
                          onChange={(e) => setPhoneNumberId(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="wa-waba">WABA ID *</Label>
                        <Input
                          id="wa-waba"
                          required
                          placeholder="102938475610293"
                          value={wabaId}
                          onChange={(e) => setWabaId(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="wa-token">Meta Access Token *</Label>
                        <Input
                          id="wa-token"
                          type="password"
                          required
                          placeholder="EAAG..."
                          value={secretValue}
                          onChange={(e) => setSecretValue(e.target.value)}
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setActiveModal(null)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={modalBusy}
                  className="bg-gradient-to-r from-[#10B981] to-[#84CC16] font-semibold text-[#0A140C]"
                >
                  {modalBusy && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                  {modalBusy ? "Connecting..." : "Connect"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
