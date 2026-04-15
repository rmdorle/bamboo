import { motion } from "framer-motion";
import { DownloadSimple, PaperPlaneTilt, Plus } from "@phosphor-icons/react";

interface Props {
  onRecord: () => void;
  onExport?: () => void;
  onReminder?: () => void;
}

export function ActionBar({ onRecord, onExport, onReminder }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <motion.button
        whileTap={{ scale: 0.98 }}
        onClick={onRecord}
        className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white shadow-[0_6px_14px_-8px_rgba(4,120,87,0.7)] transition-all hover:bg-accent-muted active:-translate-y-[1px]"
      >
        <Plus size={14} weight="bold" />
        Record contribution
      </motion.button>
      <button
        type="button"
        onClick={onExport}
        disabled={!onExport}
        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-700 transition-all hover:border-zinc-300 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <DownloadSimple size={14} weight="regular" />
        Export
      </button>
      <button
        type="button"
        onClick={onReminder}
        disabled={!onReminder}
        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-700 transition-all hover:border-zinc-300 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <PaperPlaneTilt size={14} weight="regular" />
        Send reminder
      </button>
    </div>
  );
}
