import { PayoutWidget } from "../components/dashboard/PayoutWidget";
import { GroupHealthWidget } from "../components/dashboard/GroupHealthWidget";
import { ContributionStreakWidget } from "../components/dashboard/ContributionStreakWidget";
import { RoundPayoutOrderWidget } from "../components/dashboard/RoundPayoutOrderWidget";
import { mockDashboard } from "../components/dashboard/mockData";

const BRAND = "#1D9E75";

export function SusuDashboardPage() {
  const data = mockDashboard;

  return (
    <div className="min-h-[100dvh] bg-zinc-900">
      <div className="mx-auto w-full max-w-[1200px] px-4 py-8 sm:px-6 sm:py-10 lg:px-10 lg:py-12">
        <header className="mb-8 flex flex-col gap-3 sm:mb-10 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-3 flex items-center gap-2">
              <span
                className="inline-block h-6 w-6 rounded-lg"
                style={{ backgroundColor: BRAND }}
              />
              <span className="font-mono text-xs text-zinc-400">Bamboo</span>
            </div>
            <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
              {data.groupName} · Round {data.currentMonth} of {data.totalMonths}
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tighter text-white sm:text-4xl">
              Hi Robert
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white transition-colors"
              style={{ backgroundColor: BRAND }}
            >
              Record contribution
            </button>
          </div>
        </header>

        <section className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3 xl:grid-rows-[auto_auto]">
          <div className="md:col-span-1 xl:col-span-1 xl:row-span-1">
            <PayoutWidget data={data} />
          </div>
          <div className="md:col-span-1 xl:col-span-1 xl:row-span-1">
            <GroupHealthWidget data={data} />
          </div>
          <div className="md:col-span-2 xl:col-span-1 xl:row-span-1">
            <ContributionStreakWidget data={data} />
          </div>
          <div className="md:col-span-2 xl:col-span-3 xl:row-span-1">
            <RoundPayoutOrderWidget data={data} />
          </div>
        </section>
      </div>
    </div>
  );
}
