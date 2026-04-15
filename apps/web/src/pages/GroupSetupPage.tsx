import { useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AppLayout } from "../layouts/AppLayout";
import { CreateGroupForm } from "../features/groups/CreateGroupForm";
import { InviteMembers } from "../features/groups/InviteMembers";
import { PayoutOrder } from "../features/groups/PayoutOrder";
import { ActivateGroupButton } from "../features/groups/ActivateGroupButton";
import { getGroup } from "../features/groups/api";
import type { GroupWithMembers } from "../features/groups/types";

type SetupStep = "details" | "members" | "order" | "review";

const STEPS: Array<{ id: SetupStep; label: string; hint: string }> = [
  { id: "details", label: "Details", hint: "Name, rules, visibility" },
  { id: "members", label: "Members", hint: "Invite or review" },
  { id: "order", label: "Payout order", hint: "Who goes first" },
  { id: "review", label: "Review", hint: "Activate" },
];

const LABEL: React.CSSProperties = {
  fontSize: 10,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: "var(--text-muted)",
  fontWeight: 600,
};

export function GroupSetupPage() {
  const { id: paramId } = useParams();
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
    <AppLayout>
      <div>
        <div style={LABEL}>New circle</div>
        <div
          style={{
            fontSize: 22,
            fontWeight: 700,
            color: "var(--text-primary)",
            letterSpacing: "-0.02em",
            marginTop: 4,
          }}
        >
          {groupQuery.data?.name ?? "Create a Circle"}
        </div>
        <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 6, maxWidth: 640 }}>
          A Circle is a savings round shared with trusted members. Choose private to invite only,
          or public to open a seat on the marketplace.
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "220px 1fr",
          gap: 24,
          alignItems: "flex-start",
        }}
      >
        <Stepper
          current={step}
          onChange={setStep}
          createdId={createdId}
          group={groupQuery.data ?? null}
        />

        <section>
          {step === "details" && (
            <Panel
              title="Set up your Circle"
              description="Pick how the Circle runs. You can invite members next."
            >
              <CreateGroupForm onCreated={handleCreated} />
            </Panel>
          )}

          {step === "members" && groupQuery.data && (
            <Panel
              title="Invite members"
              description={
                groupQuery.data.visibility === "public"
                  ? "Public Circles get members from the marketplace, but you can also invite directly."
                  : "Invite by phone. Each invitee gets an SMS."
              }
            >
              <InviteMembers group={groupQuery.data} />
              <div style={{ marginTop: 20, display: "flex", justifyContent: "flex-end" }}>
                <PrimaryButton
                  disabled={groupQuery.data.members.length < 2}
                  onClick={() => setStep("order")}
                >
                  Continue to payout order
                </PrimaryButton>
              </div>
            </Panel>
          )}

          {step === "order" && groupQuery.data && (
            <Panel
              title="Set the payout order"
              description="Drag to arrange, or let Bamboo randomize fairly."
            >
              <PayoutOrder group={groupQuery.data} />
              <div style={{ marginTop: 20, display: "flex", justifyContent: "flex-end" }}>
                <PrimaryButton onClick={() => setStep("review")}>
                  Review and activate
                </PrimaryButton>
              </div>
            </Panel>
          )}

          {step === "review" && groupQuery.data && (
            <Panel
              title="Review and activate"
              description="Everything in order? Activation starts round 1."
            >
              <ReviewSummary group={groupQuery.data} />
              <div style={{ marginTop: 24 }}>
                <ActivateGroupButton group={groupQuery.data} />
              </div>
            </Panel>
          )}

          {groupQuery.isLoading && step !== "details" && <PanelSkeleton />}
        </section>
      </div>
    </AppLayout>
  );
}

function Stepper({
  current,
  onChange,
  createdId,
  group,
}: {
  current: SetupStep;
  onChange: (s: SetupStep) => void;
  createdId: string | null;
  group: GroupWithMembers | null;
}) {
  return (
    <nav style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {STEPS.map((s, i) => {
        const enabled = canReach(s.id, createdId, group);
        const active = current === s.id;
        return (
          <button
            key={s.id}
            type="button"
            disabled={!enabled}
            onClick={() => enabled && onChange(s.id)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "10px 12px",
              borderRadius: "var(--radius-sm)",
              textAlign: "left",
              background: active ? "var(--bg-accent-muted)" : "transparent",
              color: active
                ? "var(--green)"
                : enabled
                  ? "var(--text-secondary)"
                  : "var(--text-hint)",
              cursor: enabled ? "pointer" : "not-allowed",
              border: active ? "0.5px solid rgba(0,194,122,0.35)" : "0.5px solid transparent",
            }}
          >
            <span
              style={{
                width: 22,
                height: 22,
                borderRadius: "50%",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 10,
                fontFamily: "ui-monospace, monospace",
                fontWeight: 600,
                background: active
                  ? "rgba(0,194,122,0.15)"
                  : enabled
                    ? "var(--bg-surface-2)"
                    : "transparent",
                color: active ? "var(--green)" : "var(--text-muted)",
                border: "0.5px solid var(--border)",
              }}
            >
              {i + 1}
            </span>
            <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
              <span style={{ fontSize: 13, fontWeight: active ? 600 : 500 }}>{s.label}</span>
              <span style={{ fontSize: 10, color: "var(--text-muted)" }}>{s.hint}</span>
            </span>
          </button>
        );
      })}
    </nav>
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
    <div
      style={{
        background: "var(--bg-surface)",
        border: "0.5px solid var(--border)",
        borderRadius: "var(--radius-lg)",
        padding: 24,
      }}
    >
      <header
        style={{
          paddingBottom: 16,
          marginBottom: 20,
          borderBottom: "0.5px solid var(--border-subtle)",
        }}
      >
        <h2
          style={{
            fontSize: 18,
            fontWeight: 600,
            color: "var(--text-primary)",
            letterSpacing: "-0.01em",
          }}
        >
          {title}
        </h2>
        <p style={{ marginTop: 4, fontSize: 12, color: "var(--text-secondary)" }}>{description}</p>
      </header>
      {children}
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div
      style={{
        background: "var(--bg-surface)",
        border: "0.5px solid var(--border)",
        borderRadius: "var(--radius-lg)",
        padding: 24,
      }}
    >
      <div
        style={{
          height: 18,
          width: 160,
          background: "var(--bg-surface-2)",
          borderRadius: 6,
        }}
      />
      <div
        style={{
          height: 12,
          width: 240,
          background: "var(--bg-surface-2)",
          borderRadius: 6,
          marginTop: 10,
        }}
      />
      <div style={{ marginTop: 24, display: "flex", flexDirection: "column", gap: 10 }}>
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            style={{
              height: 44,
              background: "var(--bg-surface-2)",
              borderRadius: "var(--radius-sm)",
            }}
          />
        ))}
      </div>
    </div>
  );
}

function ReviewSummary({ group }: { group: GroupWithMembers }) {
  const items: Array<{ label: string; value: string }> = [
    { label: "Contribution", value: `${group.contributionAmount} ${group.currency}` },
    { label: "Frequency", value: group.frequency },
    { label: "Members", value: `${group.members.length} / ${group.maxMembers}` },
    { label: "Status", value: group.status },
  ];
  return (
    <dl
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(4, 1fr)",
        gap: 20,
      }}
    >
      {items.map((i) => (
        <div key={i.label}>
          <dt style={LABEL}>{i.label}</dt>
          <dd
            style={{
              marginTop: 6,
              fontSize: 16,
              fontWeight: 600,
              color: "var(--text-primary)",
              textTransform: "capitalize",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {i.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function PrimaryButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        background: disabled ? "var(--bg-surface-2)" : "var(--green)",
        color: disabled ? "var(--text-muted)" : "var(--text-on-accent)",
        padding: "10px 18px",
        borderRadius: "var(--radius-sm)",
        fontWeight: 700,
        fontSize: 12,
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        cursor: disabled ? "not-allowed" : "pointer",
      }}
    >
      {children}
    </button>
  );
}
