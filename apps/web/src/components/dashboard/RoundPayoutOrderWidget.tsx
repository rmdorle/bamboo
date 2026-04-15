import { ListNumbers } from "@phosphor-icons/react";
import type { SusuDashboardMock } from "./mockData";

const BRAND = "#1D9E75";

interface Props {
  data: SusuDashboardMock;
}

export function RoundPayoutOrderWidget({ data }: Props) {
  const ordered = [...data.members].sort((a, b) => a.payoutPosition - b.payoutPosition);

  return (
    <article className="flex h-full flex-col rounded-2xl border border-zinc-800 bg-zinc-800/60 p-6 backdrop-blur">
      <header className="mb-5 flex items-center justify-between border-b border-zinc-700/60 pb-3">
        <h2 className="text-sm font-medium text-zinc-100">Payout order</h2>
        <ListNumbers size={14} weight="regular" className="text-zinc-400" />
      </header>

      <ul className="flex flex-col gap-3">
        {ordered.map((m) => {
          const isCurrentUser = m.id === data.currentUserId;
          const isPast = m.payoutPosition < data.currentMonth;
          const isNow = m.payoutPosition === data.currentMonth;
          const monthsUntil = m.payoutPosition - data.currentMonth;

          const pct = Math.min(
            100,
            Math.round(((data.currentMonth - 1) / Math.max(1, m.payoutPosition - 1)) * 100),
          );

          const statusLabel = isPast
            ? "Paid"
            : isNow
              ? "Receiving now"
              : `In ${monthsUntil} month${monthsUntil === 1 ? "" : "s"}`;

          return (
            <li
              key={m.id}
              className={[
                "flex items-center gap-3 rounded-xl border px-3 py-3 transition-colors",
                isCurrentUser
                  ? ""
                  : "border-zinc-700/60 bg-zinc-900/40 hover:border-zinc-600",
              ].join(" ")}
              style={
                isCurrentUser
                  ? {
                      backgroundColor: "rgba(29,158,117,0.12)",
                      borderColor: "rgba(29,158,117,0.55)",
                    }
                  : undefined
              }
            >
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
                style={{
                  backgroundColor: isCurrentUser ? BRAND : "#3F3F46",
                  color: isCurrentUser ? "#ffffff" : "#D4D4D8",
                }}
              >
                {m.initials}
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate text-sm font-medium text-zinc-100">
                    {m.name}
                    {isCurrentUser && (
                      <span
                        className="ml-2 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider"
                        style={{ backgroundColor: BRAND, color: "#fff" }}
                      >
                        You
                      </span>
                    )}
                  </p>
                  <span className="tabular font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                    #{String(m.payoutPosition).padStart(2, "0")}
                  </span>
                </div>
                <div className="mt-2">
                  <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-zinc-700/60">
                    <div
                      className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500"
                      style={{
                        width: `${isPast ? 100 : pct}%`,
                        backgroundColor: isPast ? "#71717A" : BRAND,
                      }}
                    />
                  </div>
                </div>
                <p
                  className={[
                    "mt-2 text-[11px] font-medium",
                    isPast
                      ? "text-zinc-500"
                      : isNow
                        ? "text-zinc-50"
                        : "text-zinc-300",
                  ].join(" ")}
                  style={isNow ? { color: BRAND } : undefined}
                >
                  {statusLabel}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </article>
  );
}
