import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Plus, SignOut } from "@phosphor-icons/react";
import { useAuth } from "../features/auth/useAuth";

export function DashboardPage() {
  const { user, signOut } = useAuth();
  return (
    <div className="mx-auto w-full max-w-[1080px] px-6 py-10 sm:px-10">
      <header className="mb-10 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-lg bg-accent" />
          <span className="font-mono text-sm text-zinc-900">Bamboo</span>
        </div>
        <button
          type="button"
          onClick={signOut}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-all hover:border-zinc-300"
        >
          <SignOut size={14} weight="regular" />
          Sign out
        </button>
      </header>

      <section className="grid grid-cols-1 gap-10 md:grid-cols-[1.4fr_1fr]">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-widest text-zinc-400">
            Welcome back
          </p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tighter leading-none text-zinc-900">
            {user?.displayName ?? "Let's set up your first circle."}
          </h1>
          <p className="mt-4 max-w-[52ch] text-base leading-relaxed text-zinc-600">
            Start a susu group with your family, coworkers, or market co-op. Bamboo keeps an
            auditable ledger so every round stays fair.
          </p>

          <motion.div whileTap={{ scale: 0.98 }} className="mt-8 inline-block">
            <Link
              to="/groups/new"
              className="group inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-3 text-sm font-medium text-white shadow-[0_6px_14px_-8px_rgba(4,120,87,0.7)] transition-all hover:bg-accent-muted active:-translate-y-[1px]"
            >
              <Plus size={16} weight="bold" />
              Create a group
            </Link>
          </motion.div>
        </div>

        <aside className="rounded-2.5xl border border-zinc-200 bg-white p-6 shadow-diffusion">
          <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-400">
            Your number
          </p>
          <p className="mt-2 font-mono text-lg tabular text-zinc-900">
            {user?.phoneNumber}
          </p>
          <div className="mt-5 border-t border-zinc-100 pt-4">
            <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-400">
              Preferred currency
            </p>
            <p className="mt-2 text-sm text-zinc-900">{user?.preferredCurrency ?? "USD"}</p>
          </div>
        </aside>
      </section>
    </div>
  );
}
