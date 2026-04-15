import { Heartbeat } from "@phosphor-icons/react";
import type { SusuDashboardMock } from "./mockData";

const BRAND = "#1D9E75";

interface Props {
  data: SusuDashboardMock;
}

export function GroupHealthWidget({ data }: Props) {
  const expectedPerMember = data.currentMonth;
  const totalExpected = expectedPerMember * data.members.length;
  const totalPaid = data.members.reduce(
    (sum, m) => sum + Math.min(m.paidMonths, expectedPerMember),
    0,
  );
  const score = totalExpected === 0 ? 100 : Math.round((totalPaid / totalExpected) * 100);

  const currentMembers = data.members.filter(
    (m) => m.paidMonths >= expectedPerMember,
  ).length;

  const statusLabel =
    score === 100
      ? "All members paid on time"
      : score >= 80
        ? "Group is on track"
        : score >= 60
          ? "A few members are behind"
          : "Multiple members are behind";

  const tone =
    score === 100
      ? "text-emerald-300"
      : score >= 80
        ? "text-emerald-300"
        : score >= 60
          ? "text-amber-300"
          : "text-rose-300";

  return (
    <article className="flex h-full flex-col rounded-2xl border border-zinc-800 bg-zinc-800/60 p-6 backdrop-blur">
      <header className="mb-5 flex items-center justify-between border-b border-zinc-700/60 pb-3">
        <h2 className="text-sm font-medium text-zinc-100">Group health</h2>
        <Heartbeat size={14} weight="regular" className="text-zinc-400" />
      </header>

      <div className="flex items-baseline gap-2">
        <span className="tabular text-5xl font-semibold tracking-tighter text-zinc-50 leading-none">
          {score}
        </span>
        <span className="font-mono text-sm text-zinc-500">%</span>
      </div>

      <div className="mt-5">
        <div className="relative h-2 w-full overflow-hidden rounded-full bg-zinc-700/60">
          <div
            className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-700"
            style={{ width: `${score}%`, backgroundColor: BRAND }}
          />
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 border-t border-zinc-700/60 pt-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
            Current
          </p>
          <p className="mt-1 tabular text-lg font-medium text-zinc-100">
            {currentMembers}
            <span className="font-mono text-xs text-zinc-500"> / {data.members.length}</span>
          </p>
        </div>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">Status</p>
          <p className={`mt-1 text-sm font-medium ${tone}`}>{statusLabel}</p>
        </div>
      </div>
    </article>
  );
}
