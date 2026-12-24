import { useState } from "react";
import {
  AlertTriangle,
  Clock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import type { Cart, OrderPreview, UserProfile } from "../types";

interface CartPanelProps {
  cart: Cart | null;
  user: UserProfile;
  pendingPreview: OrderPreview | null;
  onUpdateQty: (dishId: string, qty: number) => Promise<void>;
  onClear: () => Promise<void>;
  onPreview: () => Promise<void>;
  onPlaceOrder: (confirmationId: string, confirmHighValue: boolean) => Promise<void>;
}

export function CartPanel({
  cart,
  user,
  pendingPreview,
  onUpdateQty,
  onClear,
  onPreview,
  onPlaceOrder,
}: CartPanelProps) {
  const [busy, setBusy] = useState(false);
  const [highValueChecked, setHighValueChecked] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  if (!cart || cart.items.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-zinc-200/80 p-5 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <ShoppingBag className="w-4 h-4 text-[#FF5200]" />
          <h2 className="font-bold text-sm text-zinc-900">Live Cart</h2>
        </div>
        <div className="py-8 text-center">
          <div className="w-12 h-12 rounded-2xl bg-orange-50 text-[#FF5200] flex items-center justify-center mx-auto mb-3">
            <ShoppingBag className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-zinc-700">Your cart is empty</p>
          <p className="text-xs text-zinc-500 mt-1">
            Ask Genie for dishes or browse restaurants. Every add is guarded for your{" "}
            <strong className="text-zinc-700">{user.diet}</strong> diet.
          </p>
        </div>
      </div>
    );
  }

  const needsHv = Boolean(pendingPreview?.requires_high_value_confirmation);

  return (
    <div className="bg-white rounded-2xl border border-zinc-200/80 p-5 shadow-sm space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#FF5200]" />
            <h2 className="font-bold text-sm text-zinc-900">Live Cart</h2>
          </div>
          <p className="text-xs text-zinc-500 mt-0.5 font-medium">
            {cart.restaurant_name}
          </p>
        </div>
        <button
          onClick={() => void run(onClear)}
          disabled={busy}
          title="Clear cart"
          className="text-xs text-zinc-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-rose-50 transition cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="divide-y divide-zinc-100 max-h-60 overflow-y-auto pr-1">
        {cart.items.map((item) => (
          <div key={item.dish_id} className="py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className={`w-2.5 h-2.5 rounded-xs border shrink-0 flex items-center justify-center ${
                    item.veg_type === "veg"
                      ? "border-emerald-600"
                      : item.veg_type === "egg"
                        ? "border-amber-500"
                        : "border-rose-600"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      item.veg_type === "veg"
                        ? "bg-emerald-600"
                        : item.veg_type === "egg"
                          ? "bg-amber-500"
                          : "bg-rose-600"
                    }`}
                  />
                </span>
                <p className="text-xs font-semibold text-zinc-900 truncate">
                  {item.dish_name}
                </p>
              </div>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                ₹{item.unit_price} · Spice {item.spice_level}/5
                {item.jain_friendly ? " · Jain" : ""}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="flex items-center border border-zinc-200 rounded-lg bg-zinc-50">
                <button
                  disabled={busy}
                  onClick={() => void run(() => onUpdateQty(item.dish_id, item.quantity - 1))}
                  className="p-1 text-zinc-600 hover:text-[#FF5200] cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="w-5 text-center text-xs font-bold">{item.quantity}</span>
                <button
                  disabled={busy}
                  onClick={() => void run(() => onUpdateQty(item.dish_id, item.quantity + 1))}
                  className="p-1 text-zinc-600 hover:text-[#FF5200] cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
              <span className="text-xs font-bold text-zinc-900 w-12 text-right">
                ₹{item.line_total}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-dashed border-zinc-200 pt-3 space-y-1.5 text-xs">
        <div className="flex justify-between text-zinc-500">
          <span>Subtotal</span>
          <span>₹{cart.subtotal}</span>
        </div>
        <div className="flex justify-between text-zinc-500">
          <span>Delivery fee</span>
          <span>{cart.delivery_fee === 0 ? "FREE" : `₹${cart.delivery_fee}`}</span>
        </div>
        <div className="flex justify-between text-zinc-500">
          <span>GST (5%)</span>
          <span>₹{cart.taxes}</span>
        </div>
        <div className="flex justify-between text-sm font-extrabold text-zinc-900 pt-1">
          <span>Total</span>
          <span>₹{cart.total}</span>
        </div>
      </div>

      <div className="flex items-center justify-between text-[11px] bg-zinc-50 rounded-xl px-3 py-2 text-zinc-600">
        <span className="flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 text-[#FF5200]" />
          ETA ~{cart.eta_minutes ?? 30} min
        </span>
        <span className="flex items-center gap-1 text-emerald-700 font-semibold">
          <ShieldCheck className="w-3.5 h-3.5" />
          Safe for {user.diet}
        </span>
      </div>

      {!pendingPreview ? (
        <button
          disabled={busy}
          onClick={() => void run(onPreview)}
          className="w-full py-2.5 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold transition cursor-pointer disabled:opacity-60"
        >
          Preview Order & Get Confirmation ID
        </button>
      ) : (
        <div className="space-y-2.5 rounded-xl bg-orange-50/70 border border-orange-200 p-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-orange-900">Ready to confirm</span>
            <code className="text-[10px] font-mono bg-white px-1.5 py-0.5 rounded border border-orange-200 text-orange-800">
              {pendingPreview.confirmation_id.slice(0, 14)}…
            </code>
          </div>
          <p className="text-[11px] text-zinc-600">
            Deliver to: <strong className="text-zinc-800">{pendingPreview.delivery_address}</strong>
          </p>

          {needsHv && (
            <label className="flex items-start gap-2 text-[11px] bg-amber-50 border border-amber-300 rounded-lg p-2 cursor-pointer">
              <input
                type="checkbox"
                checked={highValueChecked}
                onChange={(e) => setHighValueChecked(e.target.checked)}
                className="mt-0.5 accent-[#FF5200]"
              />
              <span className="text-amber-900 font-medium leading-tight">
                <AlertTriangle className="w-3 h-3 inline mr-1 -mt-0.5" />
                I re-confirm this high-value order of ₹{pendingPreview.total} (above ₹
                {pendingPreview.high_value_threshold}).
              </span>
            </label>
          )}

          <button
            disabled={busy || (needsHv && !highValueChecked)}
            onClick={() =>
              void run(() =>
                onPlaceOrder(pendingPreview.confirmation_id, highValueChecked).then(() =>
                  setHighValueChecked(false)
                )
              )
            }
            className="w-full py-2.5 px-4 rounded-xl bg-[#FF5200] hover:bg-[#e04800] text-white text-xs font-bold transition shadow-sm cursor-pointer disabled:opacity-50"
          >
            Place Order • ₹{pendingPreview.total}
          </button>
        </div>
      )}
    </div>
  );
}
