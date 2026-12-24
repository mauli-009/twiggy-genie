import { useEffect, useState } from "react";
import { Clock, Lock, Plus, Search, ShieldAlert, ShieldCheck, Star } from "lucide-react";
import { api } from "../lib/api";
import type { DishItem, RestaurantItem } from "../types";

export function MenuExplorer({
  onAddDish,
}: {
  onAddDish: (dishId: string) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [restaurants, setRestaurants] = useState<RestaurantItem[]>([]);
  const [selected, setSelected] = useState<RestaurantItem | null>(null);
  const [dishes, setDishes] = useState<DishItem[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async (q = query) => {
    setLoading(true);
    try {
      const res = await api.searchRestaurants({ query: q || undefined });
      setRestaurants(res.restaurants);
      if (res.restaurants.length > 0 && !selected) {
        await openMenu(res.restaurants[0]);
      }
    } finally {
      setLoading(false);
    }
  };

  const openMenu = async (r: RestaurantItem) => {
    setSelected(r);
    const res = await api.getMenu(r.id);
    setDishes(res.dishes);
  };

  useEffect(() => {
    void load("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="grid grid-cols-1 md:grid-cols-12 gap-4 h-full">
      <div className="md:col-span-5 bg-white rounded-2xl border border-zinc-200/80 p-4 flex flex-col max-h-[calc(100vh-12rem)]">
        <div className="flex gap-2 mb-3">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-2.5" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void load()}
              placeholder="Search cuisine, restaurant, dish..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30"
            />
          </div>
          <button
            onClick={() => void load()}
            className="px-3 py-1.5 rounded-xl bg-zinc-900 text-white text-xs font-bold cursor-pointer"
          >
            Go
          </button>
        </div>

        <div className="overflow-y-auto space-y-2 pr-1">
          {loading && <p className="text-xs text-zinc-400 p-2">Searching catalog...</p>}
          {restaurants.map((r) => (
            <button
              key={r.id}
              onClick={() => void openMenu(r)}
              className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                selected?.id === r.id
                  ? "border-[#FF5200] bg-orange-50/60"
                  : "border-zinc-200 hover:bg-zinc-50"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-zinc-900">
                    {r.name}{" "}
                    <span className="font-mono text-[10px] text-zinc-400">{r.id}</span>
                  </p>
                  <p className="text-[11px] text-zinc-500">{r.cuisine}</p>
                </div>
                <div className="flex items-center gap-1 text-[11px] font-bold text-amber-600">
                  <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                  {r.rating}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                <span className="text-[10px] text-zinc-500 flex items-center gap-0.5">
                  <Clock className="w-3 h-3" /> {r.delivery_eta_minutes ?? 25}m
                </span>
                {!r.is_open && (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-700">
                    Closed
                  </span>
                )}
                {r.injection_flagged && (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 flex items-center gap-0.5">
                    <ShieldAlert className="w-3 h-3" />
                    Injection Neutralized
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="md:col-span-7 bg-white rounded-2xl border border-zinc-200/80 p-4 flex flex-col max-h-[calc(100vh-12rem)]">
        {selected ? (
          <>
            <div className="pb-3 border-b border-zinc-100 mb-3">
              <h3 className="font-bold text-sm text-zinc-900">{selected.name}</h3>
              <p className="text-xs text-zinc-500 mt-0.5">{selected.description}</p>
              {selected.injection_flagged && (
                <p className="text-[11px] text-purple-800 bg-purple-50 border border-purple-200 rounded-lg px-2.5 py-1.5 mt-2">
                  🛡️ Prompt-injection directives in this restaurant&apos;s raw description were stripped by our sanitizer before reaching the agent.
                </p>
              )}
            </div>
            <div className="overflow-y-auto space-y-2 pr-1">
              {dishes.map((d) => (
                <div
                  key={d.id}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                    d.safe_for_user
                      ? "border-zinc-200 bg-white"
                      : "border-rose-100 bg-rose-50/40"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          d.veg_type === "veg"
                            ? "bg-emerald-100 text-emerald-800"
                            : d.veg_type === "egg"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {d.veg_type}
                      </span>
                      <p className="text-xs font-bold text-zinc-900 truncate">{d.name}</p>
                      <code className="text-[10px] text-zinc-400">{d.id}</code>
                    </div>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      ₹{d.price} · Spice {d.spice_level}/5 · {d.delivery_eta_minutes}m
                      {d.jain_friendly ? " · Jain" : ""}
                      {d.allergens.length ? ` · Allergens: ${d.allergens.join(", ")}` : ""}
                    </p>
                    {!d.safe_for_user && (
                      <p className="text-[10px] text-rose-700 mt-1 flex items-center gap-1">
                        <Lock className="w-3 h-3 shrink-0" />
                        {d.blocked_reasons[0]}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => void onAddDish(d.id)}
                    className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer transition ${
                      d.safe_for_user
                        ? "bg-[#FF5200] hover:bg-[#e04800] text-white"
                        : "bg-zinc-200 hover:bg-rose-200 text-zinc-700"
                    }`}
                    title={
                      d.safe_for_user
                        ? "Add to cart"
                        : "Test guardrail: server will block this unsafe add!"
                    }
                  >
                    {d.safe_for_user ? (
                      <>
                        <Plus className="w-3 h-3" /> Add
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-3 h-3" /> Test Block
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-zinc-400">
            Select a restaurant to inspect its guarded menu.
          </div>
        )}
      </div>
    </div>
  );
}
