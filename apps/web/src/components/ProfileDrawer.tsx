import { useState } from "react";
import { Save, X } from "lucide-react";
import type { Diet, UserProfile } from "../types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export function ProfileDrawer({
  user,
  onSave,
  onClose,
}: {
  user: UserProfile;
  onSave: (patch: Partial<UserProfile>) => Promise<void>;
  onClose: () => void;
}) {
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saving, setSaving] = useState(false);

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const save = async () => {
    setSaving(true);
    try {
      await onSave({ city, address, diet, allergens, budget });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50 flex justify-end">
      <div className="w-full max-w-sm bg-white h-full shadow-2xl p-6 flex flex-col">
        <div className="flex items-center justify-between pb-4 border-b border-zinc-200">
          <h2 className="font-bold text-base text-zinc-900">Safety Profile & Address</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-zinc-600 mb-1">City</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl bg-white"
            >
              {CITIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-600 mb-1">
              Delivery Address (immutable to prompt injections)
            </label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-600 mb-1">Diet</label>
            <select
              value={diet}
              onChange={(e) => setDiet(e.target.value as Diet)}
              className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl bg-white"
            >
              <option value="veg">Vegetarian</option>
              <option value="jain">Jain (strict veg + jain_friendly)</option>
              <option value="eggetarian">Eggetarian</option>
              <option value="nonveg">Non-Veg</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-600 mb-1.5">
              Blocked Allergens
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer transition ${
                      active
                        ? "bg-rose-600 text-white border-rose-600"
                        : "bg-white text-zinc-600 border-zinc-200"
                    }`}
                  >
                    {a.replace("_", " ")}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-600 mb-1">
              Default Budget: ₹{budget}
            </label>
            <input
              type="range"
              min={150}
              max={5000}
              step={50}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
              className="w-full accent-[#FF5200]"
            />
          </div>
        </div>

        <button
          disabled={saving}
          onClick={() => void save()}
          className="w-full py-2.5 rounded-xl bg-[#FF5200] hover:bg-[#e04800] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {saving ? "Saving..." : "Save Profile"}
        </button>
      </div>
    </div>
  );
}
