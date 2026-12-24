import { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, ShieldAlert, Wrench } from "lucide-react";
import type { ToolTrace } from "../types";

export function ToolTraceCard({ traces }: { traces: ToolTrace[] }) {
  const [open, setOpen] = useState(false);
  if (!traces.length) return null;

  const hasBlock = traces.some((t) => !t.ok);
  const totalMs = traces.reduce((s, t) => s + t.duration_ms, 0);

  return (
    <div className="mt-2 rounded-xl border border-zinc-200 bg-zinc-50/90 overflow-hidden text-xs">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-zinc-100/80 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          )}
          <Wrench className="w-3.5 h-3.5 text-[#FF5200] shrink-0" />
          <span className="font-semibold text-zinc-700 truncate">
            {traces.length} MCP tool call{traces.length > 1 ? "s" : ""}
          </span>
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-zinc-200/80 text-zinc-600">
            /mcp
          </span>
          {hasBlock && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
              Guardrail
            </span>
          )}
        </div>
        <span className="text-zinc-400 font-mono shrink-0">{totalMs}ms</span>
      </button>

      {open && (
        <div className="border-t border-zinc-200 divide-y divide-zinc-200/70 bg-white">
          {traces.map((trace) => (
            <div key={trace.id} className="px-3 py-2 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {trace.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  )}
                  <code className="font-semibold text-zinc-900">{trace.tool}</code>
                  {trace.error_code && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                      {trace.error_code}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-mono text-zinc-400">{trace.duration_ms}ms</span>
              </div>
              <p className="text-zinc-600 leading-relaxed">{trace.result_summary}</p>
              {Object.keys(trace.args ?? {}).length > 0 && (
                <pre className="text-[10px] font-mono bg-zinc-50 border border-zinc-100 rounded p-1.5 overflow-x-auto text-zinc-500">
                  {JSON.stringify(trace.args)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
