import { Check, ChefHat, Clock, MapPin, PackageCheck, Truck, XCircle } from "lucide-react";
import type { Order, OrderStatus } from "../types";

const STEPS: Array<{ key: OrderStatus; label: string; icon: typeof Check }> = [
  { key: "PLACED", label: "Placed", icon: Clock },
  { key: "ACCEPTED", label: "Accepted", icon: Check },
  { key: "PREPARING", label: "Preparing", icon: ChefHat },
  { key: "OUT_FOR_DELIVERY", label: "On the way", icon: Truck },
  { key: "DELIVERED", label: "Delivered", icon: PackageCheck },
];

export function OrderTracker({
  orders,
  onCancel,
}: {
  orders: Order[];
  onCancel: (orderId: string) => Promise<void>;
}) {
  if (orders.length === 0) return null;

  const latest = orders[0];
  const isCancelled = latest.status === "CANCELLED";
  const currentIdx = STEPS.findIndex((s) => s.key === latest.status);
  const canCancel = ["PLACED", "ACCEPTED", "PREPARING"].includes(latest.status);

  return (
    <div className="bg-white rounded-2xl border border-zinc-200/80 p-5 shadow-sm space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                isCancelled
                  ? "bg-rose-500"
                  : latest.status === "DELIVERED"
                    ? "bg-emerald-500"
                    : "bg-[#FF5200] animate-pulse"
              }`}
            />
            <h2 className="font-bold text-sm text-zinc-900">Live Order Tracker</h2>
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
              SSE
            </span>
          </div>
          <p className="text-[11px] text-zinc-500 mt-0.5">
            <code className="font-mono text-zinc-700">{latest.id}</code> · {latest.restaurant_name} · ₹{latest.total}
          </p>
        </div>
        {canCancel && (
          <button
            onClick={() => void onCancel(latest.id)}
            className="text-[11px] font-semibold text-rose-600 hover:bg-rose-50 px-2 py-1 rounded-lg transition cursor-pointer"
          >
            Cancel
          </button>
        )}
      </div>

      {isCancelled ? (
        <div className="flex items-center gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">
          <XCircle className="w-4 h-4 shrink-0" />
          <span className="font-medium">This order was cancelled.</span>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-5 gap-1">
            {STEPS.map((step, i) => {
              const Icon = step.icon;
              const done = i <= currentIdx;
              return (
                <div key={step.key} className="flex flex-col items-center text-center gap-1">
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center transition-all ${
                      done
                        ? "bg-[#FF5200] text-white shadow-sm"
                        : "bg-zinc-100 text-zinc-400"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <span
                    className={`text-[10px] font-semibold leading-tight ${
                      done ? "text-zinc-900" : "text-zinc-400"
                    }`}
                  >
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-zinc-600 bg-zinc-50 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
            <MapPin className="w-3 h-3 text-[#FF5200] shrink-0" />
            <span className="truncate">{latest.history.at(-1)?.note ?? "Order in progress"}</span>
          </p>
        </div>
      )}
    </div>
  );
}
