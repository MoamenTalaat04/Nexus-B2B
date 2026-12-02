"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Bot,
  Camera,
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquare,
  Phone,
  PhoneCall,
  Plus,
  QrCode,
  Send,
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

type ModalChannel =
  | "whatsapp"
  | "telegram"
  | "facebook"
  | "instagram"
  | "twitter"
  | "email_google"
  | "email_microsoft"
  | "phone"
  | null;

const CHANNEL_META: Record<
  "whatsapp" | "telegram" | "facebook" | "instagram" | "twitter",
  {
    title: string;
    description: string;
    accentClass: string;
    placeholderLabel: string;
    placeholderSecret: string;
    secretLabel: string;
    labelTitle: string;
  }
> = {
  whatsapp: {
    title: "WhatsApp",
    description: "Send & receive messages, run AI conversations, and follow up automatically.",
    accentClass: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    labelTitle: "WhatsApp Phone Number",
    placeholderLabel: "+20 128 995 8192",
    secretLabel: "Cloud API Access Token (optional for QR mode)",
    placeholderSecret: "EAAG...",
  },
  telegram: {
    title: "Telegram",
    description: "Chat with leads on Telegram via your bot or connected account.",
    accentClass: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
    labelTitle: "Bot Username or Phone",
    placeholderLabel: "@nexus_sales_bot or +2010...",
    secretLabel: "Bot Token (from @BotFather)",
    placeholderSecret: "123456:ABC-DEF...",
  },
  facebook: {
    title: "Facebook Messenger",
    description: "Send and receive messages from your Facebook Page.",
    accentClass: "bg-blue-600/15 text-blue-600 dark:text-blue-400",
    labelTitle: "Facebook Page Name / ID",
    placeholderLabel: "House Tec Egypt (Page ID)",
    secretLabel: "Page Access Token",
    placeholderSecret: "EAAB...",
  },
  instagram: {
    title: "Instagram Direct",
    description: "DM leads on Instagram and let the AI handle the conversation.",
    accentClass: "bg-pink-500/15 text-pink-600 dark:text-pink-400",
    labelTitle: "Instagram Business Handle",
    placeholderLabel: "@housetec.eg",
    secretLabel: "Instagram Graph Access Token",
    placeholderSecret: "IGQVJ...",
  },
  twitter: {
    title: "X (Twitter)",
    description: "Send outreach messages and manage replies on X.",
    accentClass: "bg-zinc-500/15 text-zinc-800 dark:text-zinc-200",
    labelTitle: "X Handle",
    placeholderLabel: "@housetec_eg",
    secretLabel: "OAuth 2.0 Bearer / Access Token",
    placeholderSecret: "AAAA...",
  },
};

function ChannelIcon({ channel }: { channel: string }) {
  switch (channel) {
    case "whatsapp":
      return <MessageCircle className="size-5 text-emerald-600 dark:text-emerald-400" />;
    case "telegram":
      return <Send className="size-5 text-sky-500" />;
    case "facebook":
      return <MessageSquare className="size-5 text-blue-600" />;
    case "instagram":
      return <Camera className="size-5 text-pink-500" />;
    case "twitter":
      return <span className="text-sm font-black text-foreground">𝕏</span>;
    case "email":
      return <Mail className="size-5 text-amber-600 dark:text-amber-400" />;
    default:
      return <PhoneCall className="size-5 text-emerald-600 dark:text-emerald-400" />;
  }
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
  const [voiceProvider, setVoiceProvider] = useState("browser_webrtc_demo");
  const [oauthInfo, setOauthInfo] = useState<{ configured: boolean; auth_url?: string; limitation?: string } | null>(null);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceReply, setVoiceReply] = useState<string | null>(null);
  const [tgStatus, setTgStatus] = useState<{
    connected: boolean;
    chat_id?: string | null;
    bot_username?: string | null;
    bot_configured?: boolean;
    link_code?: string | null;
    link_url?: string | null;
  } | null>(null);
  const [tgBusy, setTgBusy] = useState(false);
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
    api
      .get<{
        connected: boolean;
        chat_id?: string | null;
        bot_username?: string | null;
        bot_configured?: boolean;
        link_code?: string | null;
        link_url?: string | null;
      }>("/telegram/status")
      .then((res) => {
        if (active) setTgStatus(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleTelegramLink() {
    setTgBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.post<typeof tgStatus>("/telegram/link", {});
      setTgStatus(res);
      setMessage("Telegram link code generated. Open the bot link and press Start.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not generate Telegram link.");
    } finally {
      setTgBusy(false);
    }
  }

  async function handleTelegramUnlink() {
    setTgBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.post<typeof tgStatus>("/telegram/unlink", {});
      setTgStatus(res);
      setMessage("Telegram owner alerts unlinked.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not unlink Telegram.");
    } finally {
      setTgBusy(false);
    }
  }

  async function handleTelegramTest() {
    setTgBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.post<{ ok: boolean }>("/telegram/test", {});
      setMessage(res.ok ? "Test alert sent to your Telegram!" : "Telegram bot could not send message.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not send test alert.");
    } finally {
      setTgBusy(false);
    }
  }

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

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "nexus:channel-authorized") {
        setMessage(`Authorized ${event.data.channel}${event.data.email ? ` (${event.data.email})` : ""} via Auth0.`);
        void loadChannels();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [loadChannels]);

  function openEmailOAuthPopup(provider: "google" | "microsoft") {
    setError(null);
    setMessage(null);
    const popup = window.open(
      `/api/v1/channels/email/oauth/${provider}`,
      "nexus_email_oauth",
      "width=540,height=680,noopener=no",
    );
    if (!popup) {
      openModal(provider === "google" ? "email_google" : "email_microsoft");
    }
  }

  function runBrowserVoiceDemo() {
    type SpeechRecognitionCtor = new () => {
      lang: string;
      interimResults: boolean;
      onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
    };
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      const demoReply = "أهلاً بك! أنا مساعد المبيعات الصوتي من Nexus. ممكن أعرف تفاصيل طلبك؟";
      setVoiceReply(demoReply);
      if ("speechSynthesis" in window) {
        const u = new SpeechSynthesisUtterance(demoReply);
        u.lang = "ar-EG";
        window.speechSynthesis.speak(u);
      }
      return;
    }
    const rec = new SpeechRec();
    rec.lang = "ar-EG";
    rec.interimResults = false;
    setVoiceListening(true);
    setVoiceReply(null);
    rec.onresult = (ev) => {
      const spoken = ev.results[0]?.[0]?.transcript || "";
      const reply = `سمعتك: "${spoken}". أهلاً بك في Nexus B2B! تم تسجيل المكالمة التجريبية.`;
      setVoiceReply(reply);
      if ("speechSynthesis" in window) {
        const u = new SpeechSynthesisUtterance(reply);
        u.lang = "ar-EG";
        window.speechSynthesis.speak(u);
      }
    };
    rec.onerror = () => setVoiceListening(false);
    rec.onend = () => setVoiceListening(false);
    rec.start();
  }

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
    setOauthInfo(null);
    setVoiceReply(null);
    setActiveModal(ch);
    if (ch === "facebook" || ch === "instagram" || ch === "twitter") {
      api
        .get<{ configured: boolean; auth_url?: string; limitation?: string }>(`/channels/${ch}/oauth-info`)
        .then(setOauthInfo)
        .catch(() => setOauthInfo(null));
    }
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
        const backendChannel =
          activeModal === "email_google" || activeModal === "email_microsoft" ? "email" : activeModal;
        const provider =
          activeModal === "email_google"
            ? "google_gmail"
            : activeModal === "email_microsoft"
              ? "microsoft_outlook"
              : activeModal === "phone"
                ? voiceProvider
                : activeModal === "whatsapp"
                  ? "whatsapp_qr"
                  : activeModal;

        await api.post(`/channels/${backendChannel}/authorize`, {
          provider,
          account_label: accountLabel.trim() || `${backendChannel} connected`,
          auth_mode: activeModal === "whatsapp" ? waMode : "oauth",
          config: activeModal === "phone" ? { voice_provider: voiceProvider } : {},
          secrets: secretValue.trim() ? { token: secretValue.trim() } : {},
        });
      }
      setActiveModal(null);
      setMessage("Channel authorized and connected successfully.");
      await loadChannels();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Authorization failed.");
    } finally {
      setModalBusy(false);
    }
  }

  async function handleDisconnect(channel: string) {
    setError(null);
    setMessage(null);
    try {
      await api.delete(`/channels/${channel}`);
      setMessage(`Disconnected ${channel}.`);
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

  const renderChannelCard = (key: "whatsapp" | "telegram" | "facebook" | "instagram" | "twitter") => {
    const meta = CHANNEL_META[key];
    const conn = channels[key];
    const isConnected = conn?.status === "connected";

    return (
      <Card
        key={key}
        className={cn(
          "flex flex-col justify-between border-border/80 bg-card transition-colors",
          isConnected && "border-emerald-500/40 dark:border-lime-400/40",
        )}
      >
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className={cn("flex size-9 items-center justify-center rounded-xl", meta.accentClass)}>
                <ChannelIcon channel={key} />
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
                onClick={() => void handleDisconnect(key)}
                className="text-[11px] font-semibold text-rose-600 hover:underline dark:text-rose-400"
              >
                Disconnect
              </button>
            </div>
          ) : (
            <Button
              type="button"
              onClick={() => openModal(key)}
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

  const emailConn = channels.email;
  const emailConnected = emailConn?.status === "connected";
  const phoneConn = channels.phone;
  const phoneConnected = phoneConn?.status === "connected";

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
              Connect your communication channels so the AI agent can reach out to leads, chat with them, and update their status automatically.
            </p>
          </div>

          {loadingChannels ? (
            <div className="flex min-h-[200px] items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" />
              Loading channels...
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {renderChannelCard("whatsapp")}
              {renderChannelCard("telegram")}
              {renderChannelCard("facebook")}
              {renderChannelCard("instagram")}
              {renderChannelCard("twitter")}

              {/* Email Card (Google + Microsoft) */}
              <Card
                className={cn(
                  "flex flex-col justify-between border-border/80 bg-card",
                  emailConnected && "border-emerald-500/40 dark:border-lime-400/40",
                )}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex size-9 items-center justify-center rounded-xl bg-amber-500/15">
                        <ChannelIcon channel="email" />
                      </div>
                      <CardTitle className="text-sm font-bold">Email</CardTitle>
                    </div>
                    <Badge
                      variant={emailConnected ? "default" : "secondary"}
                      className={cn(
                        "text-[10px]",
                        emailConnected && "bg-emerald-500/15 text-emerald-700 dark:bg-lime-500/20 dark:text-lime-300",
                      )}
                    >
                      {emailConnected ? "Connected" : "Not connected"}
                    </Badge>
                  </div>
                  <CardDescription className="mt-2 text-xs leading-relaxed">
                    Send personalized outreach emails and handle replies with AI.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2 pt-0">
                  {emailConnected ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-surface/60 px-3 py-2 text-xs dark:border-[#223D27] dark:bg-[#0A140C]/60">
                      <span className="truncate font-medium">{emailConn?.account_label}</span>
                      <button
                        type="button"
                        onClick={() => void handleDisconnect("email")}
                        className="text-[11px] font-semibold text-rose-600 hover:underline dark:text-rose-400"
                      >
                        Disconnect
                      </button>
                    </div>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openEmailOAuthPopup("google")}
                        className="w-full justify-center text-xs font-semibold"
                      >
                        Connect with Google
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openEmailOAuthPopup("microsoft")}
                        className="w-full justify-center text-xs font-semibold"
                      >
                        Connect with Microsoft
                      </Button>
                      <button
                        type="button"
                        onClick={() => openModal("email_google")}
                        className="w-full text-center text-[11px] text-muted-foreground hover:underline"
                      >
                        Or enter SMTP / token manually
                      </button>
                    </>
                  )}
                </CardContent>
              </Card>

              {/* Phone (AI Calling) */}
              <Card
                className={cn(
                  "flex flex-col justify-between border-border/80 bg-card sm:col-span-2 lg:col-span-1",
                  phoneConnected && "border-emerald-500/40 dark:border-lime-400/40",
                )}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex size-9 items-center justify-center rounded-xl bg-emerald-500/15">
                        <ChannelIcon channel="phone" />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <CardTitle className="text-sm font-bold">Phone (AI Calling)</CardTitle>
                        <Badge variant="outline" className="px-1.5 py-0 text-[9px]">
                          Beta
                        </Badge>
                      </div>
                    </div>
                  </div>
                  <CardDescription className="mt-2 text-xs leading-relaxed">
                    Let the AI call leads, talk with them using voice (TTS/STT), and update their status automatically.
                  </CardDescription>
                </CardHeader>
                <CardContent className="pt-0">
                  {phoneConnected ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-surface/60 px-3 py-2 text-xs dark:border-[#223D27] dark:bg-[#0A140C]/60">
                      <span className="truncate font-medium">{phoneConn?.account_label}</span>
                      <button
                        type="button"
                        onClick={() => void handleDisconnect("phone")}
                        className="text-[11px] font-semibold text-rose-600 hover:underline dark:text-rose-400"
                      >
                        Disconnect
                      </button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      onClick={() => openModal("phone")}
                      className="w-full justify-center bg-[#122616] text-xs font-semibold text-white hover:bg-[#1B3821] dark:bg-lime-500 dark:text-[#0A140C] dark:hover:bg-lime-400"
                    >
                      Authorize
                      <ExternalLink className="ml-1.5 size-3.5" />
                    </Button>
                  )}
                </CardContent>
              </Card>
            </div>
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
                <p className="font-semibold text-foreground">Connect your channels</p>
                <p className="mt-0.5 text-muted-foreground">
                  Authorize WhatsApp, Telegram, Email, Phone, and more.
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
                  The AI agent reaches out to leads, chats with them (text or voice), and answers their questions.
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

      {/* Telegram Owner Escalation Alerts Card */}
      <Card className="border-border/80 bg-card">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-500">
                <Send className="size-4" />
              </div>
              <div>
                <CardTitle className="text-base">Telegram Owner Alerts (Escalations)</CardTitle>
                <CardDescription className="text-xs">
                  Receive instant Telegram notifications when a lead becomes hot, asks for a manager, or needs approval.
                </CardDescription>
              </div>
            </div>
            <Badge variant={tgStatus?.connected ? "default" : "secondary"}>
              {tgStatus?.connected ? `Linked (${tgStatus.chat_id})` : "Not linked"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          {tgStatus?.connected ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-surface/50 px-4 py-3 dark:border-[#223D27]">
              <span className="text-foreground">
                Alerts are delivered to chat ID <span className="font-mono font-semibold">{tgStatus.chat_id}</span>.
              </span>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" variant="outline" disabled={tgBusy} onClick={() => void handleTelegramTest()}>
                  Send Test Alert
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={tgBusy} onClick={() => void handleTelegramUnlink()}>
                  Unlink
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-surface/50 px-4 py-3 dark:border-[#223D27]">
              <div className="space-y-1">
                <p className="font-medium text-foreground">
                  {tgStatus?.link_code
                    ? `Link code: ${tgStatus.link_code}`
                    : "Generate a one-time link to connect your Telegram account."}
                </p>
                {tgStatus?.link_url ? (
                  <a
                    href={tgStatus.link_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-sky-600 hover:underline dark:text-sky-400"
                  >
                    Open in Telegram ({tgStatus.bot_username})
                    <ExternalLink className="size-3" />
                  </a>
                ) : tgStatus?.link_code ? (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">
                    Send <code>/start {tgStatus.link_code}</code> to your configured Telegram bot (set TELEGRAM_BOT_USERNAME in .env for a direct link).
                  </p>
                ) : null}
              </div>
              <Button type="button" size="sm" disabled={tgBusy} onClick={() => void handleTelegramLink()}>
                {tgBusy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Send className="mr-1.5 size-3.5" />}
                {tgStatus?.link_code ? "Regenerate Link" : "Link Telegram"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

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
              <Badge variant={settings.telegram_connected ? "default" : "secondary"}>
                Notifications: Telegram {settings.telegram_connected ? "Connected" : "Not linked"}
              </Badge>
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
                <ChannelIcon
                  channel={
                    activeModal === "email_google" || activeModal === "email_microsoft"
                      ? "email"
                      : activeModal
                  }
                />
                <h3 className="text-base font-bold text-foreground">
                  {activeModal === "whatsapp"
                    ? "Authorize WhatsApp"
                    : activeModal === "email_google"
                      ? "Connect Google Gmail"
                      : activeModal === "email_microsoft"
                        ? "Connect Microsoft Outlook"
                        : activeModal === "phone"
                          ? "Authorize Phone (AI Calling)"
                          : `Authorize ${CHANNEL_META[activeModal].title}`}
                </h3>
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

              {(activeModal === "email_google" || activeModal === "email_microsoft") && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="email-addr">Email Address *</Label>
                    <Input
                      id="email-addr"
                      type="email"
                      required
                      placeholder={
                        activeModal === "email_google" ? "sales@yourcompany.com" : "sales@company.onmicrosoft.com"
                      }
                      value={accountLabel}
                      onChange={(e) => setAccountLabel(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="email-secret">OAuth Token / App Password</Label>
                    <Input
                      id="email-secret"
                      type="password"
                      placeholder="Optional for sandbox; encrypted on save"
                      value={secretValue}
                      onChange={(e) => setSecretValue(e.target.value)}
                    />
                  </div>
                </>
              )}

              {activeModal === "phone" && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="phone-caller">Your Caller ID / Phone Number *</Label>
                    <Input
                      id="phone-caller"
                      required
                      placeholder="+20 128 995 8192"
                      value={accountLabel}
                      onChange={(e) => setAccountLabel(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="voice-provider">Voice Transport (TTS / STT)</Label>
                    <select
                      id="voice-provider"
                      value={voiceProvider}
                      onChange={(e) => setVoiceProvider(e.target.value)}
                      className="h-9 w-full rounded-lg border border-input bg-card px-3 text-xs dark:border-[#223D27] dark:bg-[#112014]"
                    >
                      <option value="browser_webrtc_demo">Browser Voice Demo (Free TTS/STT)</option>
                      <option value="twilio_sip">Twilio / SIP Trunk (Real PSTN Calls)</option>
                    </select>
                  </div>
                  {voiceProvider === "browser_webrtc_demo" && (
                    <div className="space-y-2 rounded-xl border border-border/80 bg-surface/50 p-3 text-xs dark:border-[#223D27]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">Browser AI Voice Test (STT/TTS)</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={voiceListening}
                          onClick={runBrowserVoiceDemo}
                        >
                          {voiceListening ? "Listening..." : "Test Voice Call"}
                        </Button>
                      </div>
                      {voiceReply && <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{voiceReply}</p>}
                    </div>
                  )}
                  {voiceProvider === "twilio_sip" && (
                    <div className="space-y-1.5">
                      <Label htmlFor="twilio-token">Twilio Auth Token / SIP Secret</Label>
                      <Input
                        id="twilio-token"
                        type="password"
                        placeholder="Encrypted credential"
                        value={secretValue}
                        onChange={(e) => setSecretValue(e.target.value)}
                      />
                    </div>
                  )}
                </>
              )}

              {activeModal !== "whatsapp" &&
                activeModal !== "email_google" &&
                activeModal !== "email_microsoft" &&
                activeModal !== "phone" && (
                  <>
                    {oauthInfo?.configured && oauthInfo.auth_url && (
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full justify-center text-xs font-semibold"
                        onClick={() => window.open(oauthInfo.auth_url, "nexus_social_oauth", "width=540,height=680")}
                      >
                        Continue with {CHANNEL_META[activeModal].title} OAuth
                        <ExternalLink className="ml-1.5 size-3.5" />
                      </Button>
                    )}
                    {oauthInfo && !oauthInfo.configured && oauthInfo.limitation && (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                        {oauthInfo.limitation}
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-label">{CHANNEL_META[activeModal].labelTitle} *</Label>
                      <Input
                        id="ch-label"
                        required
                        placeholder={CHANNEL_META[activeModal].placeholderLabel}
                        value={accountLabel}
                        onChange={(e) => setAccountLabel(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ch-secret">{CHANNEL_META[activeModal].secretLabel}</Label>
                      <Input
                        id="ch-secret"
                        type="password"
                        placeholder={CHANNEL_META[activeModal].placeholderSecret}
                        value={secretValue}
                        onChange={(e) => setSecretValue(e.target.value)}
                      />
                    </div>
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
                  {modalBusy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Phone className="mr-1.5 size-3.5 hidden" />}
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
