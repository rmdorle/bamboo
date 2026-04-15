import { Flame } from "@phosphor-icons/react";
import type { SusuDashboardMock } from "./mockData";

const BRAND = "#1D9E75";

interface Props {
  data: SusuDashboardMock;
}

export function ContributionStreakWidget({ data }: Props) {
  const me = data.members.find((m) => m.id === data.currentUserId);
  const streak = me?.paidMonths ?? 0;

  const dots = Array.from({ length: data.totalMonths }, (_, i) => {
    const monthNumber = i + 1;
    if (monthNumber <= streak) return "paid" as const;
    if (monthNumber === data.currentMonth) return "current" as const;
    return "upcoming" as const;
  });

  return (
    <article className="flex h-full flex-col rounded-2xl border border-zinc-800 bg-zinc-800/60 p-6 backdrop-blur">
      <header className="mb-5 flex items-center justify-between border-b border-zinc-700/60 pb-3">
        <h2 className="text-sm font-medium text-zinc-100">Your streak</h2>
        <Flame size={14} weight="regular" className="text-zinc-400" />
      </header>

      <div className="flex items-baseline gap-2">
        <span className="tabular text-5xl font-semibold tracking-tighter text-zinc-50 leading-none">
          {streak}
        </span>
        <span className="font-mono text-xs uppercase tracking-widest text-zinc-500">
          month{streak === 1 ? "" : "s"} on time
        </span>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2.5">
        {dots.map((state, i) => (
          <span
            key={i}
            className="relative flex items-center justify-center"
            style={{ width: 18, height: 18 }}
          >
            {state === "paid" && (
              <span
                className="block h-full w-full rounded-full"
                style={{ backgroundColor: BRAND }}
              />
            )}
            {state === "current" && (
              <>
                <span
                  className="absolute inset-0 animate-ping rounded-full opacity-40"
                  style={{ backgroundColor: BRAND }}
                />
                <span
                  className="relative block h-3 w-3 rounded-full ring-2 ring-zinc-900"
                  style={{ backgroundColor: BRAND }}
                />
              </>
            )}
            {state === "upcoming" && (
              <span className="block h-full w-full rounded-full border border-dashed border-zinc-600" />
            )}
          </span>
        ))}
      </div>

      <p className="mt-4 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
        {data.totalMonths} total months in this round
      </p>
    </article>
  );
}
