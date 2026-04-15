import { Crown } from "@phosphor-icons/react";
import type { SusuDashboardMock } from "./mockData";

const BRAND = "#1D9E75";

interface Props {
  data: SusuDashboardMock;
}

export function PayoutWidget({ data }: Props) {
  const me = data.members.find((m) => m.id === data.currentUserId);
  if (!me) return null;

  const totalMembers = data.members.length;
  const monthsUntilPayout = Math.max(0, me.payoutPosition - data.currentMonth);
  const monthsUntilLabel =
    monthsUntilPayout === 0
      ? "This month"
      : `In ${monthsUntilPayout} month${monthsUntilPayout === 1 ? "" : "s"}`;
  const ahead = data.members.find((m) => m.payoutPosition === me.payoutPosition - 1);

  const size = 128;
  const stroke = 10;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const pct = Math.min(1, me.payoutPosition / totalMembers);
  const dashOffset = circumference * (1 - pct);

  return (
    <Card title="Your payout" accent={<Crown size={14} weight="regular" className="text-zinc-400" />}>
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:gap-6">
        <div className="relative shrink-0" style={{ width: size, height: size }}>
          <svg width={size} height={size} className="-rotate-90">
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              stroke="#3F3F46"
              strokeWidth={stroke}
              fill="none"
            />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              stroke={BRAND}
              strokeWidth={stroke}
              strokeLinecap="round"
              fill="none"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: "stroke-dashoffset 600ms cubic-bezier(0.16,1,0.3,1)" }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="tabular font-mono text-[10px] uppercase tracking-widest text-zinc-500">
              Position
            </span>
            <span className="tabular text-3xl font-semibold tracking-tight text-zinc-50">
              {me.payoutPosition}
              <span className="text-zinc-500 font-mono text-lg"> / {totalMembers}</span>
            </span>
          </div>
        </div>

        <dl className="flex-1 space-y-4">
          <div>
            <dt className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
              Estimated payout
            </dt>
            <dd className="tabular mt-1 text-2xl font-semibold tracking-tight text-zinc-50">
              ${data.monthlyPayout.toLocaleString(undefined, { minimumFractionDigits: 2 })}{" "}
              <span className="text-xs font-mono uppercase tracking-widest text-zinc-500">
                {data.currency}
              </span>
            </dd>
          </div>
          <div>
            <dt className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
              Time to payout
            </dt>
            <dd className="mt-1 text-sm font-medium text-zinc-100">{monthsUntilLabel}</dd>
          </div>
          {ahead && (
            <div>
              <dt className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                Next recipient
              </dt>
              <dd className="mt-1 flex items-center gap-2 text-sm text-zinc-200">
                <span
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                  style={{ backgroundColor: BRAND }}
                >
                  {ahead.initials}
                </span>
                {ahead.name}
              </dd>
            </div>
          )}
        </dl>
      </div>
    </Card>
  );
}

function Card({
  title,
  accent,
  children,
}: {
  title: string;
  accent?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <article className="flex h-full flex-col rounded-2xl border border-zinc-800 bg-zinc-800/60 p-6 backdrop-blur">
      <header className="mb-5 flex items-center justify-between border-b border-zinc-700/60 pb-3">
        <h2 className="text-sm font-medium text-zinc-100">{title}</h2>
        {accent}
      </header>
      <div className="flex-1">{children}</div>
    </article>
  );
}
