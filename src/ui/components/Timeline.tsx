import type { TimelineStep } from "../../lib/timeline.js";

export default function Timeline({ steps }: { steps: TimelineStep[] }) {
  return (
    <ol className="space-y-0">
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        const dot =
          s.state === "done"
            ? "bg-brand border-brand"
            : s.state === "active"
              ? "bg-panel border-brand2 animate-pulse"
              : "bg-panel border-edge";
        const text = s.state === "pending" ? "text-muted" : "text-white";
        return (
          <li key={s.id} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span className={`mt-1 h-3 w-3 shrink-0 rounded-full border-2 ${dot}`} />
              {!last && <span className={`w-px flex-1 ${s.state === "done" ? "bg-brand/60" : "bg-edge"}`} />}
            </div>
            <div className={`pb-4 ${text}`}>
              <div className="text-sm font-medium">{s.label}</div>
              {s.detail && <div className="mt-0.5 text-xs text-muted">{s.detail}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
