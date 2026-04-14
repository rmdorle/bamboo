import { useEffect, useState } from "react";
import {
  DndContext,
  DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { DotsSixVertical, Shuffle, ListNumbers } from "@phosphor-icons/react";
import { updatePositions } from "./api";
import type { GroupMemberSummary, GroupWithMembers } from "./types";
import { cn } from "../../lib/cn";

interface Props {
  group: GroupWithMembers;
}

export function PayoutOrder({ group }: Props) {
  const [items, setItems] = useState<GroupMemberSummary[]>(group.members);
  const qc = useQueryClient();

  useEffect(() => {
    setItems(group.members);
  }, [group.members]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const saveMutation = useMutation({
    mutationFn: (orderedUserIds: string[]) =>
      updatePositions(group.id, orderedUserIds, false),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["group", group.id] }),
  });

  const randomizeMutation = useMutation({
    mutationFn: () => updatePositions(group.id, items.map((i) => i.userId), true),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["group", group.id] }),
  });

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = items.findIndex((i) => i.id === active.id);
    const newIndex = items.findIndex((i) => i.id === over.id);
    setItems((list) => arrayMove(list, oldIndex, newIndex));
  };

  const dirty = items.some((it, i) => it.userId !== group.members[i]?.userId);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-end justify-between border-b border-zinc-200 pb-3">
        <div className="flex items-center gap-2">
          <ListNumbers size={18} weight="regular" className="text-zinc-600" />
          <h3 className="text-sm font-medium text-zinc-900">Payout order</h3>
        </div>
        <button
          type="button"
          onClick={() => randomizeMutation.mutate()}
          disabled={randomizeMutation.isPending || saveMutation.isPending || items.length < 2}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-all hover:border-zinc-300 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Shuffle size={13} weight="regular" />
          {randomizeMutation.isPending ? "Shuffling…" : "Randomize"}
        </button>
      </header>

      {items.length < 2 ? (
        <p className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs text-zinc-600">
          Invite at least 2 members before setting the payout order.
        </p>
      ) : (
        <>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
              <ul className="flex flex-col gap-2">
                {items.map((m, index) => (
                  <SortableRow key={m.id} item={m} position={index + 1} />
                ))}
              </ul>
            </SortableContext>
          </DndContext>

          <motion.button
            type="button"
            layout
            disabled={!dirty || saveMutation.isPending}
            onClick={() => saveMutation.mutate(items.map((i) => i.userId))}
            whileTap={{ scale: 0.98 }}
            className="mt-2 flex items-center justify-center gap-2 self-start rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-accent-muted active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300"
          >
            {saveMutation.isPending ? "Saving…" : dirty ? "Save order" : "Order saved"}
          </motion.button>
          {saveMutation.isError && (
            <p className="rounded-lg border border-rose-100 bg-rose-50/60 px-3 py-2 text-xs text-rose-700">
              {(saveMutation.error as Error).message}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function SortableRow({ item, position }: { item: GroupMemberSummary; position: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
  });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-center gap-3 rounded-xl border bg-white px-3 py-3 transition-shadow",
        isDragging
          ? "border-accent/30 shadow-diffusion"
          : "border-zinc-200",
      )}
    >
      <button
        type="button"
        aria-label="Drag to reorder"
        {...attributes}
        {...listeners}
        className="cursor-grab touch-none rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-50 hover:text-zinc-700 active:cursor-grabbing"
      >
        <DotsSixVertical size={16} weight="bold" />
      </button>
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 font-mono text-xs font-semibold tabular text-zinc-700">
        {String(position).padStart(2, "0")}
      </span>
      <div className="flex flex-col">
        <span className="text-sm font-medium text-zinc-900">
          {item.user.displayName ?? "Unnamed member"}
        </span>
        <span className="tabular font-mono text-[11px] text-zinc-500">
          {item.user.phoneNumber}
        </span>
      </div>
    </li>
  );
}
