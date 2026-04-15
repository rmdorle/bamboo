import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Check } from "@phosphor-icons/react";
import { confirmContribution } from "./api";

interface Props {
  contributionId: string;
  groupId: string;
  roundId: string;
}

export function ConfirmButton({ contributionId, groupId, roundId }: Props) {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => confirmContribution(contributionId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["round", groupId, roundId] });
      qc.invalidateQueries({ queryKey: ["group", groupId] });
    },
  });

  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.96 }}
      disabled={mutation.isPending}
      onClick={() => mutation.mutate()}
      className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-2.5 py-1.5 text-xs font-medium text-white transition-all hover:bg-accent-muted active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300"
    >
      <Check size={12} weight="bold" />
      {mutation.isPending ? "Confirming…" : "Confirm"}
    </motion.button>
  );
}
