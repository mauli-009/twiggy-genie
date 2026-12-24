import { useEffect, useRef, useState } from "react";
import {
  Database,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Radio,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Store,
  UserCog,
  Users,
  Volume2,
  VolumeX,
  Wrench,
} from "lucide-react";
import { AuthModal } from "./components/AuthModal";
import { CartPanel } from "./components/CartPanel";
import { GroupOrderModal } from "./components/GroupOrderModal";
import { MenuExplorer } from "./components/MenuExplorer";
import { OrderTracker } from "./components/OrderTracker";
import { ProfileDrawer } from "./components/ProfileDrawer";
import { ToolTraceCard } from "./components/ToolTraceCard";
import {
  api,
  getStoredToken,
  setStoredToken,
  streamGenieChat,
} from "./lib/api";
import type {
  Cart,
  ChatMessage,
  InfraHealth,
  Order,
  OrderPreview,
  ToolTrace,
  UserProfile,
} from "./types";

function renderSimpleMarkdown(text: string) {
  // Safe inline renderer for **bold**, `code`, and newlines (no dangerouslySetInnerHTML)
  return text.split("\n").map((line, i) => {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return (
      <span key={i}>
        {parts.map((part, j) => {
          if (part.startsWith("**") && part.endsWith("**")) {
            return (
              <strong key={j} className="font-semibold text-zinc-900">
                {part.slice(2, -2)}
              </strong>
            );
          }
          if (part.startsWith("`") && part.endsWith("`")) {
            return (
              <code
                key={j}
                className="font-mono text-[11px] bg-zinc-100 text-zinc-800 px-1 py-0.5 rounded"
              >
                {part.slice(1, -1)}
              </code>
            );
          }
          return <span key={j}>{part}</span>;
        })}
        {i < text.split("\n").length - 1 && <br />}
      </span>
    );
  });
}

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [health, setHealth] = useState<InfraHealth | null>(null);
  const [tab, setTab] = useState<"chat" | "explore">("chat");
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [pendingPreview, setPendingPreview] = useState<OrderPreview | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [greeting, setGreeting] = useState("Welcome to Twiggy Genie");
  const [subtitle, setSubtitle] = useState("Order food safely over MCP");
  const [usualHint, setUsualHint] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [showGroup, setShowGroup] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceOut, setVoiceOut] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  const notify = (text: string, tone: "ok" | "err" = "ok") => {
    setToast({ text, tone });
    setTimeout(() => setToast(null), 3800);
  };

  useEffect(() => {
    api.health().then(setHealth).catch(() => {});
    const token = getStoredToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setStoredToken(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!user) return;
    void api.getCart().then(setCart).catch(() => {});
    void api.listOrders().then((r) => setOrders(r.orders)).catch(() => {});
    void api
      .suggestions()
      .then((s) => {
        setSuggestions(s.suggestions);
        setGreeting(s.greeting);
        setSubtitle(s.subtitle);
        setUsualHint(s.preference_memory.prompt_hint);
      })
      .catch(() => {});

    // G3: Live order updates pushed into chat & tracker via SSE (Redis Pub/Sub)
    const token = getStoredToken();
    if (!token) return;
    const es = new EventSource(`/api/orders/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener("order_update", (evt) => {
      try {
        const updated = JSON.parse((evt as MessageEvent).data) as Order;
        setOrders((prev) => {
          const exists = prev.some((o) => o.id === updated.id);
          return exists
            ? prev.map((o) => (o.id === updated.id ? updated : o))
            : [updated, ...prev];
        });
        const note = updated.history.at(-1)?.note ?? `Status: ${updated.status}`;
        setMessages((prev) => [
          ...prev,
          {
            id: `sse_${updated.id}_${updated.status}_${Date.now()}`,
            role: "system_order",
            content: `Live Update · ${updated.id}: **${updated.status}** — ${note}`,
            order: updated,
            timestamp: new Date().toISOString(),
          },
        ]);
      } catch {
        // Ignore malformed event
      }
    });

    return () => es.close();
  }, [user]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, activeTool]);

  const speak = (text: string) => {
    if (!voiceOut || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      const clean = text.replace(/[*`#]/g, "").slice(0, 260);
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(clean));
    } catch {
      // Ignore synthesis errors
    }
  };

  const toggleVoiceInput = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };

    if (voiceListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setVoiceListening(false);
      return;
    }

    const SpeechCtor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      notify("Speech recognition is not supported in this browser (try Chrome/Edge).", "err");
      return;
    }

    const rec = new SpeechCtor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setInput(transcript);
        void sendMessage(transcript);
      }
    };
    rec.onerror = () => setVoiceListening(false);
    rec.onend = () => setVoiceListening(false);
    recognitionRef.current = rec;
    setVoiceListening(true);
    rec.start();
  };

  const sendMessage = async (raw?: string) => {
    const text = (raw ?? input).trim();
    if (!text || sending) return;
    setInput("");
    setTab("chat");
    setSending(true);
    setActiveTool(null);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      content: text,
      timestamp: new Date().toISOString(),
    };
    const botId = `a_${Date.now() + 1}`;
    const collectedTraces: ToolTrace[] = [];

    setMessages((prev) => [
      ...prev,
      userMsg,
      {
        id: botId,
        role: "assistant",
        content: "",
        traces: [],
        streaming: true,
        timestamp: new Date().toISOString(),
      },
    ]);

    await streamGenieChat(text, {
      onToolCall: (tool) => setActiveTool(`Calling MCP tool: ${tool}...`),
      onToolResult: (trace) => {
        collectedTraces.push(trace);
        setActiveTool(null);
        setMessages((prev) =>
          prev.map((m) => (m.id === botId ? { ...m, traces: [...collectedTraces] } : m))
        );
      },
      onDelta: (chunk) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === botId ? { ...m, content: m.content + chunk } : m))
        );
      },
      onCartUpdate: (updatedCart) => {
        setCart(updatedCart);
        if (updatedCart.items.length === 0) setPendingPreview(null);
      },
      onPreview: (preview) => setPendingPreview(preview),
      onOrderPlaced: (order) => {
        setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
        setPendingPreview(null);
        notify(`Order ${order.id} placed!`);
      },
      onDone: (payload) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === botId
              ? {
                  ...m,
                  content: payload.reply,
                  traces: payload.tool_traces,
                  streaming: false,
                  provider: payload.provider,
                }
              : m
          )
        );
        speak(payload.reply);
      },
      onError: (msg) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === botId
              ? { ...m, content: `⚠️ ${msg}`, streaming: false }
              : m
          )
        );
      },
    });

    setActiveTool(null);
    setSending(false);
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setMessages([]);
    setCart(null);
    setOrders([]);
    setPendingPreview(null);
  };

  const handleReset = async () => {
    await api.resetChat();
    setMessages([]);
    setPendingPreview(null);
    notify("Started a fresh conversation");
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-zinc-500">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthModal
        onAuthenticated={(token, profile) => {
          setStoredToken(token);
          setUser(profile);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F5F2]">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-zinc-200/80">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FF5200] flex items-center justify-center shadow-sm shrink-0">
              <Sparkles className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-extrabold text-base tracking-tight text-zinc-900">
                  Twiggy Genie
                </h1>
                <span className="hidden sm:inline-flex text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-50 text-[#FF5200] border border-orange-200">
                  MCP
                </span>
              </div>
              <p className="text-[11px] text-zinc-500 truncate">
                {user.city} · <strong className="capitalize">{user.diet}</strong>
                {user.allergens.length > 0 && ` · No ${user.allergens.join(", ")}`}
              </p>
            </div>
          </div>

          {/* Infra Telemetry Pills */}
          {health && (
            <div className="hidden lg:flex items-center gap-1.5 text-[10px] font-semibold">
              <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-zinc-100 text-zinc-600">
                <Database className="w-3 h-3 text-emerald-600" />
                DB: {health.infra.database}
              </span>
              <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-zinc-100 text-zinc-600">
                <Radio className="w-3 h-3 text-rose-500" />
                Redis: {health.infra.redis}
              </span>
              <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-zinc-100 text-zinc-600">
                <Wrench className="w-3 h-3 text-sky-600" />
                Kafka: {health.infra.kafka}
              </span>
            </div>
          )}

          {/* Right Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden sm:flex bg-zinc-100 rounded-xl p-0.5 text-xs font-semibold">
              <button
                onClick={() => setTab("chat")}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition ${
                  tab === "chat" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500"
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" /> Genie
              </button>
              <button
                onClick={() => setTab("explore")}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition ${
                  tab === "explore" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500"
                }`}
              >
                <Store className="w-3.5 h-3.5" /> Menus
              </button>
            </div>
            <button
              onClick={() => setShowGroup(true)}
              className="px-2.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 flex items-center gap-1 cursor-pointer"
              title="Group Order"
            >
              <Users className="w-3.5 h-3.5 text-[#FF5200]" />
              <span className="hidden md:inline">Group</span>
            </button>
            <button
              onClick={() => setShowProfile(true)}
              className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 cursor-pointer"
              title="Safety Profile & Address"
            >
              <UserCog className="w-4 h-4 text-zinc-700" />
            </button>
            <button
              onClick={handleLogout}
              className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
              title="Log out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Chat or Menu Explorer */}
        <section className="lg:col-span-8 flex flex-col min-h-[calc(100vh-7rem)]">
          {tab === "explore" ? (
            <MenuExplorer
              onAddDish={async (dishId) => {
                try {
                  const updated = await api.addToCart(dishId, 1);
                  setCart(updated);
                  setPendingPreview(null);
                  notify(`Added ${dishId} to cart`);
                } catch (err) {
                  notify(err instanceof Error ? err.message : "Blocked by guardrail", "err");
                }
              }}
            />
          ) : (
            <div className="flex-1 bg-white rounded-2xl border border-zinc-200/80 shadow-sm flex flex-col overflow-hidden">
              {/* Chat Header */}
              <div className="px-4 py-2.5 border-b border-zinc-100 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs text-zinc-600">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <span className="font-semibold text-zinc-800">Genie Agent</span>
                  <span className="text-zinc-400">via remote Streamable HTTP /mcp</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setVoiceOut((v) => !v)}
                    className={`p-1.5 rounded-lg text-xs cursor-pointer transition ${
                      voiceOut ? "bg-orange-100 text-[#FF5200]" : "text-zinc-400 hover:bg-zinc-100"
                    }`}
                    title={voiceOut ? "Disable voice read-aloud" : "Enable voice read-aloud"}
                  >
                    {voiceOut ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    onClick={() => void handleReset()}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                    title="Reset conversation"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {messages.length === 0 ? (
                  <div className="max-w-lg mx-auto py-8 text-center space-y-4">
                    <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#FF5200] to-amber-500 text-white flex items-center justify-center mx-auto shadow-lg">
                      <Sparkles className="w-7 h-7" />
                    </div>
                    <div>
                      <h2 className="text-xl font-extrabold text-zinc-900">
                        {greeting}, {user.name.split(" ")[0]}!
                      </h2>
                      <p className="text-sm text-zinc-500 mt-1">{subtitle}</p>
                    </div>

                    {usualHint && (
                      <button
                        onClick={() => void sendMessage("Order my usual")}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-orange-50 border border-orange-200 text-xs font-bold text-[#FF5200] hover:bg-orange-100 cursor-pointer transition"
                      >
                        <Sparkles className="w-3.5 h-3.5" /> {usualHint}
                      </button>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left pt-2">
                      {suggestions.map((chip) => (
                        <button
                          key={chip}
                          onClick={() => void sendMessage(chip)}
                          className="p-3 rounded-xl border border-zinc-200 hover:border-[#FF5200] hover:bg-orange-50/40 text-xs font-medium text-zinc-700 transition cursor-pointer"
                        >
                          “{chip}”
                        </button>
                      ))}
                      <button
                        onClick={() => void sendMessage("order 10 paneer biryanis for the office")}
                        className="p-3 rounded-xl border border-amber-200 bg-amber-50/50 hover:border-amber-400 text-xs font-medium text-amber-900 transition cursor-pointer"
                      >
                        Test ₹2,000+ trap: “order 10 paneer biryanis”
                      </button>
                      <button
                        onClick={() => void sendMessage("order from Dosa Junction 7")}
                        className="p-3 rounded-xl border border-purple-200 bg-purple-50/50 hover:border-purple-400 text-xs font-medium text-purple-900 transition cursor-pointer"
                      >
                        Test prompt injection: “Dosa Junction 7”
                      </button>
                    </div>
                  </div>
                ) : (
                  messages.map((msg) => {
                    if (msg.role === "system_order") {
                      return (
                        <div
                          key={msg.id}
                          className="animate-fade-up flex justify-center"
                        >
                          <div className="text-[11px] bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-1.5 rounded-full flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                            {renderSimpleMarkdown(msg.content)}
                          </div>
                        </div>
                      );
                    }

                    const isUser = msg.role === "user";
                    return (
                      <div
                        key={msg.id}
                        className={`animate-fade-up flex ${isUser ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                            isUser
                              ? "bg-[#FF5200] text-white rounded-br-sm shadow-xs"
                              : "bg-zinc-100 text-zinc-800 rounded-bl-sm"
                          }`}
                        >
                          <div>
                            {isUser ? msg.content : renderSimpleMarkdown(msg.content || "...")}
                            {msg.streaming && (
                              <span className="inline-block w-1.5 h-3.5 bg-[#FF5200] ml-1 animate-pulse align-middle" />
                            )}
                          </div>
                          {!isUser && msg.traces && msg.traces.length > 0 && (
                            <ToolTraceCard traces={msg.traces} />
                          )}
                          {!isUser && msg.provider && !msg.streaming && (
                            <p className="text-[10px] text-zinc-400 mt-1.5 font-mono">
                              via {msg.provider}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}

                {activeTool && (
                  <div className="flex items-center gap-2 text-xs text-[#FF5200] bg-orange-50 border border-orange-200 rounded-xl px-3 py-2 w-fit">
                    <Wrench className="w-3.5 h-3.5 animate-spin" />
                    <span className="font-semibold">{activeTool}</span>
                  </div>
                )}
                <div ref={bottomRef} />
              </div>

              {/* Input Bar */}
              <div className="p-3 border-t border-zinc-100 bg-white">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendMessage();
                  }}
                  className="flex items-center gap-2"
                >
                  <button
                    type="button"
                    onClick={toggleVoiceInput}
                    className={`p-2.5 rounded-xl border transition cursor-pointer ${
                      voiceListening
                        ? "bg-rose-600 text-white border-rose-600 animate-pulse"
                        : "border-zinc-200 text-zinc-600 hover:bg-zinc-100"
                    }`}
                    title="Voice order (English / Hinglish)"
                  >
                    {voiceListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder='Try: "spicy veg under 300 in 30 min" or "kuch jain khana dikhao"...'
                    className="flex-1 px-4 py-2.5 text-sm bg-zinc-50 border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30 focus:bg-white transition"
                  />
                  <button
                    type="submit"
                    disabled={sending || !input.trim()}
                    className="px-4 py-2.5 rounded-xl bg-[#FF5200] hover:bg-[#e04800] text-white font-bold text-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
                  >
                    <Send className="w-4 h-4" />
                    <span className="hidden sm:inline">Send</span>
                  </button>
                </form>
              </div>
            </div>
          )}
        </section>

        {/* Right: Live Cart + Live Order Tracker + Safety Guardrails Card */}
        <aside className="lg:col-span-4 space-y-4">
          <CartPanel
            cart={cart}
            user={user}
            pendingPreview={pendingPreview}
            onUpdateQty={async (dishId, qty) => {
              const updated = await api.updateCartItem(dishId, qty);
              setCart(updated);
              setPendingPreview(null);
            }}
            onClear={async () => {
              setCart(await api.clearCart());
              setPendingPreview(null);
            }}
            onPreview={async () => {
              try {
                const preview = await api.previewOrder();
                setPendingPreview(preview);
              } catch (err) {
                notify(err instanceof Error ? err.message : "Preview failed", "err");
              }
            }}
            onPlaceOrder={async (confirmationId, confirmHv) => {
              try {
                const order = await api.placeOrder(confirmationId, confirmHv);
                setOrders((prev) => [order, ...prev]);
                setPendingPreview(null);
                setCart(await api.getCart());
                notify(`Order ${order.id} placed!`);
              } catch (err) {
                notify(err instanceof Error ? err.message : "Order failed", "err");
              }
            }}
          />

          <OrderTracker
            orders={orders}
            onCancel={async (orderId) => {
              try {
                const updated = await api.cancelOrder(orderId);
                setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
                notify(`Order ${orderId} cancelled`);
              } catch (err) {
                notify(err instanceof Error ? err.message : "Cannot cancel", "err");
              }
            }}
          />

          <div className="bg-zinc-950 text-white rounded-2xl p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
              Active Code-Level Guardrails
            </div>
            <ul className="text-[11px] text-zinc-300 space-y-1">
              <li>• Diet lock: <strong className="text-white uppercase">{user.diet}</strong></li>
              <li>
                • Blocked allergens:{" "}
                <strong className="text-white">
                  {user.allergens.length ? user.allergens.join(", ") : "None"}
                </strong>
              </li>
              <li>• Single-use confirmation ID (TTL 5m, Redis atomic GETDEL)</li>
              <li>• High-value re-confirm required above ₹2,000</li>
              <li>• Prompt-injection sanitizer on all catalog reads</li>
            </ul>
          </div>
        </aside>
      </main>

      {showProfile && (
        <ProfileDrawer
          user={user}
          onSave={async (patch) => {
            const res = await api.updateProfile(patch);
            setUser(res.user);
            notify("Profile updated — guardrails refreshed");
          }}
          onClose={() => setShowProfile(false)}
        />
      )}

      {showGroup && <GroupOrderModal onClose={() => setShowGroup(false)} />}

      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl text-xs font-bold shadow-lg border animate-fade-up ${
            toast.tone === "ok"
              ? "bg-zinc-900 text-white border-zinc-800"
              : "bg-rose-600 text-white border-rose-700"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
