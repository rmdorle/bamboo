import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowLeft } from "@phosphor-icons/react";
import { CreateGroupForm } from "../features/groups/CreateGroupForm";
import { InviteMembers } from "../features/groups/InviteMembers";
import { PayoutOrder } from "../features/groups/PayoutOrder";
import { ActivateGroupButton } from "../features/groups/ActivateGroupButton";
import { getGroup } from "../features/groups/api";
import type { GroupWithMembers } from "../features/groups/types";
import { cn } from "../lib/cn";

type SetupStep = "details" | "members" | "order" | "review";

const STEPS: Array<{ id: SetupStep; label: string }> = [
  { id: "details", label: "Details" },
  { id: "members", label: "Members" },
  { id: "order", label: "Order" },
  { id: "review", label: "Review" },
];

export function GroupSetupPage() {
  const { id: paramId } = useParams();
  const navigate = useNavigate();
  const [createdId, setCreatedId] = useState<string | null>(paramId ?? null);
  const [step, setStep] = useState<SetupStep>(paramId ? "members" : "details");

  const groupQuery = useQuery({
    queryKey: ["group", createdId],
    queryFn: () => getGroup(createdId!),
    enabled: !!createdId,
  });

  const handleCreated = (group: GroupWithMembers) => {
    setCreatedId(group.id);
    setStep("members");
  };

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
        <div className="flex items-center gap-2 font-mono text-xs text-zinc-500">
          <div className="h-5 w-5 rounded-md bg-accent" />
          <span>Bamboo</span>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-10 md:grid-cols-[220px_1fr]">
        <nav className="flex flex-row gap-2 md:flex-col md:gap-1">
          {STEPS.map((s, i) => {
            const enabled = canReach(s.id, createdId, groupQuery.data ?? null);
            const active = step === s.id;
            return (
              <button
                key={s.id}
                type="button"
                disabled={!enabled}
                onClick={() => enabled && setStep(s.id)}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-all",
                  active
                    ? "bg-zinc-900 text-white"
                    : enabled
                      ? "text-zinc-700 hover:bg-zinc-100"
                      : "cursor-not-allowed text-zinc-300",
                )}
              >
                <span
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded-full font-mono text-[11px] tabular",
                    active
                      ? "bg-white/15 text-white"
                      : enabled
                        ? "bg-zinc-100 text-zinc-600"
                        : "bg-zinc-50 text-zinc-300",
                  )}
                >
                  {i + 1}
                </span>
                <span className="font-medium">{s.label}</span>
              </button>
            );
          })}
        </nav>

        <section>
          <motion.div
            key={step}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 100, damping: 20 }}
          >
            {step === "details" && (
              <Panel
                title="Create your group"
                description="Set the rules. You can invite members after."
              >
                <CreateGroupForm onCreated={handleCreated} />
              </Panel>
            )}

            {step === "members" && groupQuery.data && (
              <Panel
                title={groupQuery.data.name}
                description="Invite members by phone. They'll get an SMS invite."
              >
                <InviteMembers group={groupQuery.data} />
                <div className="mt-6 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep("order")}
                    disabled={groupQuery.data.members.length < 2}
                    className="rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-300"
                  >
                    Continue to payout order
                  </button>
                </div>
              </Panel>
            )}

            {step === "order" && groupQuery.data && (
              <Panel
                title="Set the payout order"
                description="Drag to arrange, or let Bamboo randomize fairly."
              >
                <PayoutOrder group={groupQuery.data} />
                <div className="mt-6 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep("review")}
                    className="rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-zinc-800"
                  >
                    Review and activate
                  </button>
                </div>
              </Panel>
            )}

            {step === "review" && groupQuery.data && (
              <Panel
                title="Review and activate"
                description="Everything in order? Activation starts round 1."
              >
                <ReviewSummary group={groupQuery.data} />
                <div className="mt-8">
                  <ActivateGroupButton group={groupQuery.data} />
                </div>
              </Panel>
            )}

            {groupQuery.isLoading && step !== "details" && <PanelSkeleton />}
          </motion.div>
        </section>
      </div>
    </div>
  );
}

function canReach(
  step: SetupStep,
  createdId: string | null,
  group: GroupWithMembers | null,
): boolean {
  if (step === "details") return true;
  if (!createdId) return false;
  if (step === "members") return true;
  if (step === "order") return !!group && group.members.length >= 2;
  if (step === "review") return !!group && group.members.length >= 2;
  return false;
}

function Panel({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2.5xl border border-zinc-200 bg-white p-8 shadow-diffusion md:p-10">
      <header className="mb-6 border-b border-zinc-100 pb-4">
        <h2 className="text-2xl font-semibold tracking-tight text-zinc-900">{title}</h2>
        <p className="mt-1 text-sm text-zinc-600">{description}</p>
      </header>
      {children}
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div className="rounded-2.5xl border border-zinc-200 bg-white p-10">
      <div className="h-6 w-40 animate-pulse rounded-md bg-zinc-100" />
      <div className="mt-2 h-4 w-64 animate-pulse rounded-md bg-zinc-100" />
      <div className="mt-8 space-y-3">
        <div className="h-12 animate-pulse rounded-xl bg-zinc-50" />
        <div className="h-12 animate-pulse rounded-xl bg-zinc-50" />
        <div className="h-12 animate-pulse rounded-xl bg-zinc-50" />
      </div>
    </div>
  );
}

function ReviewSummary({ group }: { group: GroupWithMembers }) {
  return (
    <dl className="grid grid-cols-2 gap-y-6 md:grid-cols-4">
      <SummaryItem label="Contribution" value={`${group.contributionAmount} ${group.currency}`} />
      <SummaryItem label="Frequency" value={group.frequency} />
      <SummaryItem label="Members" value={`${group.members.length} / ${group.maxMembers}`} />
      <SummaryItem label="Status" value={group.status} />
    </dl>
  );
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-mono text-[10px] uppercase tracking-widest text-zinc-400">{label}</dt>
      <dd className="mt-1 text-lg font-medium tabular text-zinc-900 capitalize">{value}</dd>
    </div>
  );
}
