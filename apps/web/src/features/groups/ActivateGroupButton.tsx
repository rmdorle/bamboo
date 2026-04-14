import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { activateGroup } from "./api";
import type { GroupWithMembers } from "./types";

interface Props {
  group: GroupWithMembers;
}

const SPRING = { type: "spring" as const, stiffness: 100, damping: 20 };

export function ActivateGroupButton({ group }: Props) {
  const [confirming, setConfirming] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const mutation = useMutation({
    mutationFn: () => activateGroup(group.id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["group", group.id] });
      navigate("/dashboard", { replace: true });
    },
  });

  if (group.status !== "forming") {
    return (
      <div className="inline-flex items-center gap-2 rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">
        <CheckCircle size={14} weight="fill" />
        Group is {group.status}
      </div>
    );
  }

  const ready =
    group.members.length >= 2 &&
    group.members.every((m, i) => m.payoutPosition === i + 1);

  return (
    <AnimatePresence mode="wait">
      {!confirming ? (
        <motion.button
          key="activate"
          layout
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={SPRING}
          type="button"
          onClick={() => setConfirming(true)}
          disabled={!ready}
          whileTap={{ scale: 0.98 }}
          className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-medium text-white shadow-[0_6px_14px_-8px_rgba(4,120,87,0.7)] transition-all hover:bg-accent-muted active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:shadow-none"
        >
          Activate group
        </motion.button>
      ) : (
        <motion.div
          key="confirm"
          layout
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={SPRING}
          className="flex flex-col gap-3 rounded-2.5xl border border-amber-200 bg-amber-50/50 p-4"
        >
          <div className="flex items-start gap-2">
            <WarningCircle size={18} weight="regular" className="mt-0.5 text-amber-600" />
            <p className="text-sm leading-relaxed text-amber-900">
              Activating locks the member list and starts the first round. Contributions open{" "}
              immediately.
            </p>
          </div>
          <div className="flex gap-2">
            <motion.button
              type="button"
              onClick={() => mutation.mutate()}
              disabled={mutation.isPending}
              whileTap={{ scale: 0.98 }}
              className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition-all hover:bg-accent-muted active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300"
            >
              {mutation.isPending ? "Activating…" : "Yes, activate"}
            </motion.button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={mutation.isPending}
              className="rounded-xl border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 transition-all hover:border-zinc-300"
            >
              Cancel
            </button>
          </div>
          {mutation.isError && (
            <p className="text-xs text-rose-700">
              {extractApiError(mutation.error) ?? (mutation.error as Error).message}
            </p>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function extractApiError(err: unknown): string | null {
  if (err && typeof err === "object" && "response" in err) {
    const r = (err as { response?: { data?: { error?: string } } }).response;
    return r?.data?.error ?? null;
  }
  return null;
}
