import { useState } from "react";
import { Copy, ShieldCheck, Users, X } from "lucide-react";
import { api } from "../lib/api";
import type { GroupOrderRoom } from "../types";

export function GroupOrderModal({ onClose }: { onClose: () => void }) {
  const [room, setRoom] = useState<GroupOrderRoom | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [dishId, setDishId] = useState("D0001");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const create = async () => {
    setError(null);
    try {
      setRoom(await api.createGroup());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create room");
    }
  };

  const join = async () => {
    setError(null);
    try {
      setRoom(await api.joinGroup(joinCode.trim().toUpperCase()));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Room not found");
    }
  };

  const addDish = async () => {
    if (!room) return;
    setError(null);
    try {
      setRoom(await api.addGroupItem(room.code, dishId.trim().toUpperCase(), 1));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add dish");
    }
  };

  const copyLink = async () => {
    if (!room) return;
    const url = `${window.location.origin}/?group=${room.code}`;
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#FF5200]" />
            <h2 className="font-bold text-base">Group Order Room</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-zinc-500">
          Friends join via shared link. The room enforces the{" "}
          <strong className="text-zinc-800">strictest combined diet & allergen policy</strong>{" "}
          across all members!
        </p>

        {!room ? (
          <div className="space-y-3">
            <button
              onClick={() => void create()}
              className="w-full py-2.5 rounded-xl bg-[#FF5200] hover:bg-[#e04800] text-white text-sm font-bold cursor-pointer"
            >
              Create Shared Group Order
            </button>
            <div className="flex gap-2">
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="Enter room code (e.g. A1B2C3)"
                className="flex-1 px-3 py-2 text-sm border border-zinc-200 rounded-xl"
              />
              <button
                onClick={() => void join()}
                className="px-4 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold cursor-pointer"
              >
                Join
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between bg-orange-50 border border-orange-200 rounded-xl p-3">
              <div>
                <p className="text-[11px] font-semibold text-orange-800">Share Code</p>
                <p className="font-mono font-extrabold text-lg text-[#FF5200]">{room.code}</p>
              </div>
              <button
                onClick={() => void copyLink()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-orange-200 text-xs font-semibold cursor-pointer hover:bg-orange-100"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied ? "Copied!" : "Copy Link"}
              </button>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 bg-emerald-50 rounded-lg px-2.5 py-1.5">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              Policy: <strong>{room.diet_policy}</strong>
              {room.allergen_policy.length > 0 && ` · Blocks: ${room.allergen_policy.join(", ")}`}
            </div>

            <div className="text-xs text-zinc-600">
              Members: {room.members.map((m) => m.name).join(", ")}
            </div>

            <div className="flex gap-2">
              <input
                value={dishId}
                onChange={(e) => setDishId(e.target.value)}
                placeholder="Dish ID (e.g. D0001)"
                className="flex-1 px-3 py-2 text-xs font-mono border border-zinc-200 rounded-xl"
              />
              <button
                onClick={() => void addDish()}
                className="px-3 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold cursor-pointer"
              >
                Add Item
              </button>
            </div>

            {room.items.length > 0 && (
              <div className="border-t border-zinc-100 pt-2 space-y-1 text-xs">
                {room.items.map((item, idx) => (
                  <div key={`${item.dish_id}-${idx}`} className="flex justify-between">
                    <span>
                      {item.quantity}× {item.dish_name}{" "}
                      <span className="text-zinc-400">({item.added_by})</span>
                    </span>
                    <span className="font-bold">₹{item.line_total}</span>
                  </div>
                ))}
                <div className="flex justify-between font-extrabold pt-1 border-t border-zinc-100">
                  <span>Group Total</span>
                  <span>₹{room.total}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
