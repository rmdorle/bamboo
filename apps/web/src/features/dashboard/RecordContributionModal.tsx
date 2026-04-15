import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import { X } from "@phosphor-icons/react";
import { getRoundStatus } from "../contributions/api";
import { RecordContributionForm } from "../contributions/RecordContributionForm";

interface Props {
  open: boolean;
  groupId: string;
  roundId: string | null;
  onClose: () => void;
}

export function RecordContributionModal({ open, groupId, roundId, onClose }: Props) {
  const query = useQuery({
    queryKey: ["round", groupId, roundId],
    queryFn: () => getRoundStatus(groupId, roundId!),
    enabled: open && !!roundId,
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-start justify-center bg-zinc-900/30 p-4 pt-16 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.98, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -4 }}
            transition={{ type: "spring", stiffness: 140, damping: 20 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-2.5xl border border-zinc-200 bg-white p-8 shadow-diffusion"
          >
            <header className="mb-6 flex items-start justify-between">
              <div>
                <h2 className="text-xl font-semibold tracking-tight text-zinc-900">
                  Record contribution
                </h2>
                <p className="mt-1 text-xs text-zinc-500">
                  Mobile money confirms instantly. Cash stays pending.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
              >
                <X size={16} weight="bold" />
              </button>
            </header>
            {!roundId && (
              <p className="text-sm text-zinc-600">No active round on this group.</p>
            )}
            {query.isLoading && (
              <div className="space-y-3">
                <div className="h-10 animate-pulse rounded-xl bg-zinc-100" />
                <div className="h-10 animate-pulse rounded-xl bg-zinc-100" />
                <div className="h-10 animate-pulse rounded-xl bg-zinc-100" />
              </div>
            )}
            {query.data && <RecordContributionForm status={query.data} />}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
