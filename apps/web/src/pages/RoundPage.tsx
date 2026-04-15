import { useParams, Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "@phosphor-icons/react";
import { getRoundStatus } from "../features/contributions/api";
import { RoundProgressBar } from "../features/contributions/RoundProgressBar";
import { RecordContributionForm } from "../features/contributions/RecordContributionForm";
import { ContributionList } from "../features/contributions/ContributionList";
import { PaymentFlow } from "../features/payments/PaymentFlow";
import { useAuth } from "../features/auth/useAuth";

export function RoundPage() {
  const { groupId, roundId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();

  const query = useQuery({
    queryKey: ["round", groupId, roundId],
    queryFn: () => getRoundStatus(groupId!, roundId!),
    enabled: !!groupId && !!roundId,
  });

  if (query.isLoading) {
    return <RoundSkeleton />;
  }

  if (query.isError || !query.data) {
    return (
      <div className="mx-auto max-w-[900px] px-6 py-10">
        <p className="rounded-xl border border-rose-100 bg-rose-50/60 px-4 py-3 text-sm text-rose-700">
          Could not load this round.
        </p>
      </div>
    );
  }

  const status = query.data;
  const isAdmin = status.group.adminId === user?.id;
  const collected = Number(status.round.totalCollected);
  const expected = Number(status.round.totalExpected);

  return (
    <div className="mx-auto w-full max-w-[1080px] px-6 py-10 sm:px-10">
      <header className="mb-8 flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate("/dashboard")}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-800"
        >
          <ArrowLeft size={14} weight="bold" />
          Dashboard
        </button>
        <Link to={`/groups/${status.group.id}`} className="font-mono text-xs text-zinc-500 hover:text-zinc-800">
          {status.group.name}
        </Link>
      </header>

      <section className="grid grid-cols-1 gap-10 md:grid-cols-[1.3fr_1fr]">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-widest text-zinc-400">
            Round {String(status.round.roundNumber).padStart(2, "0")}
          </p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tighter leading-none text-zinc-900">
            {status.round.recipient.displayName ?? status.round.recipient.phoneNumber}
          </h1>
          <p className="mt-3 text-sm text-zinc-600">
            is the recipient of this round. Due{" "}
            <span className="tabular font-mono text-zinc-800">
              {new Date(status.round.dueDate).toLocaleDateString(undefined, {
                year: "numeric",
                month: "short",
                day: "2-digit",
              })}
            </span>
            .
          </p>

          <div className="mt-8 rounded-2.5xl border border-zinc-200 bg-white p-6 shadow-diffusion">
            <RoundProgressBar
              collected={collected}
              expected={expected}
              currency={status.group.currency}
            />
          </div>
        </div>

        {isAdmin ? (
          <aside className="rounded-2.5xl border border-zinc-200 bg-white p-6 shadow-diffusion">
            <h2 className="text-sm font-medium text-zinc-900">Record a contribution</h2>
            <p className="mt-1 text-xs text-zinc-500">
              Mobile-money payments confirm instantly. Cash stays pending until you confirm.
            </p>
            <div className="mt-5">
              <RecordContributionForm status={status} />
            </div>
          </aside>
        ) : (
          <aside className="rounded-2.5xl border border-zinc-200 bg-white p-6 shadow-diffusion">
            <h2 className="text-sm font-medium text-zinc-900">Contribute to this round</h2>
            <p className="mt-1 text-xs text-zinc-500">
              Pay directly from your mobile-money wallet. You'll get a prompt on your phone.
            </p>
            <div className="mt-5">
              <PaymentFlow
                status={status}
                preferredProvider={user?.mobileMoneyProvider ?? "orange"}
              />
            </div>
          </aside>
        )}
      </section>

      <section className="mt-14">
        <ContributionList status={status} isAdmin={isAdmin} />
      </section>
    </div>
  );
}

function RoundSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1080px] px-6 py-10 sm:px-10">
      <div className="h-4 w-24 animate-pulse rounded bg-zinc-100" />
      <div className="mt-4 h-10 w-72 animate-pulse rounded bg-zinc-100" />
      <div className="mt-10 h-32 animate-pulse rounded-2.5xl bg-zinc-100" />
    </div>
  );
}
