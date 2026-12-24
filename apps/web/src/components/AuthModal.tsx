import { useState } from "react";
import { ShieldCheck, Sparkles, Zap } from "lucide-react";
import { api } from "../lib/api";
import type { Diet, UserProfile } from "../types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export function AuthModal({
  onAuthenticated,
}: {
  onAuthenticated: (token: string, user: UserProfile) => void;
}) {
  const [tab, setTab] = useState<"demo" | "login" | "signup">("demo");
  const [name, setName] = useState("Mauli");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState(500);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (tab === "demo") {
        const res = await api.quickDemoToken({ diet, allergens, city, budget, name: name || "Guest" });
        onAuthenticated(res.token, res.user);
      } else if (tab === "login") {
        const res = await api.login(email, password);
        onAuthenticated(res.token, res.user);
      } else {
        const res = await api.signup({ name, email, password, city, diet, allergens, budget });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#FFF6F1] via-[#F6F5F2] to-[#EFECE6] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-xl border border-zinc-200/80 overflow-hidden">
        <div className="bg-zinc-950 text-white p-6">
          <div className="flex items-center gap-2.5 mb-2">
            <div className="w-9 h-9 rounded-xl bg-[#FF5200] flex items-center justify-center shadow-lg">
              <Sparkles className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="font-extrabold text-xl tracking-tight">Twiggy Genie</h1>
              <p className="text-[11px] text-zinc-400">AI Food Ordering over Remote MCP</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 mt-3 text-[10px] font-semibold">
            <span className="px-2 py-0.5 rounded-full bg-white/10 text-orange-300">Streamable HTTP /mcp</span>
            <span className="px-2 py-0.5 rounded-full bg-white/10 text-emerald-300">Code-Level Guardrails</span>
            <span className="px-2 py-0.5 rounded-full bg-white/10 text-sky-300">Redis + Kafka</span>
          </div>
        </div>

        <div className="p-6">
          <div className="grid grid-cols-3 gap-1 p-1 bg-zinc-100 rounded-xl mb-5 text-xs font-semibold">
            {(["demo", "login", "signup"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setTab(t);
                  setError(null);
                }}
                className={`py-2 rounded-lg transition cursor-pointer ${
                  tab === t ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-700"
                }`}
              >
                {t === "demo" ? "Quick Try" : t === "login" ? "Log In" : "Sign Up"}
              </button>
            ))}
          </div>

          <form onSubmit={(e) => void submit(e)} className="space-y-3.5">
            {tab !== "login" && (
              <div>
                <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30"
                />
              </div>
            )}

            {tab !== "demo" && (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Email</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    placeholder="you@example.com"
                    className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Password</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={tab === "signup" ? 6 : 1}
                    placeholder="••••••"
                    className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30"
                  />
                </div>
              </>
            )}

            {tab !== "login" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-zinc-600 mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl bg-white"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as Diet)}
                      className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl bg-white"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1.5">
                    Blocked Allergens (enforced in MCP code)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                            active
                              ? "bg-rose-600 text-white border-rose-600"
                              : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400"
                          }`}
                        >
                          {a.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                    Default Budget (₹{budget})
                  </label>
                  <input
                    type="range"
                    min={150}
                    max={3000}
                    step={50}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    className="w-full accent-[#FF5200]"
                  />
                </div>
              </>
            )}

            {error && (
              <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-[#FF5200] hover:bg-[#e04800] text-white font-bold text-sm shadow-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
            >
              <Zap className="w-4 h-4" />
              {busy
                ? "Starting session..."
                : tab === "demo"
                  ? "Launch Genie Session"
                  : tab === "login"
                    ? "Log In"
                    : "Create Account"}
            </button>
          </form>

          <p className="text-[11px] text-zinc-400 text-center mt-4 flex items-center justify-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            Per-user JWT auth · Isolated cart & MCP bearer token
          </p>
        </div>
      </div>
    </div>
  );
}
