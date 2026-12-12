import * as React from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DndContextProps,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
  type DragEndEvent,
  type DragStartEvent,
  type ScreenReaderInstructions,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { restrictToHorizontalAxis, restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
  type SortableContextProps,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "@/lib/utils";

type SortableValue = string | number;
type SortableOrientation = "vertical" | "horizontal";

interface SortableRootContextValue {
  items: SortableValue[];
  strategy: SortableContextProps["strategy"];
}

const SortableRootContext = React.createContext<SortableRootContextValue | null>(null);

function useSortableRoot(consumer: string) {
  const context = React.useContext(SortableRootContext);
  if (!context) throw new Error(consumer + " 必须放在 Sortable 内部");
  return context;
}

interface SortableItemContextValue {
  id: string;
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners | undefined;
  setActivatorNodeRef: (node: HTMLElement | null) => void;
  isDragging: boolean;
  disabled: boolean;
}

const SortableItemContext = React.createContext<SortableItemContextValue | null>(null);

function useSortableItem(consumer: string) {
  const context = React.useContext(SortableItemContext);
  if (!context) throw new Error(consumer + " 必须放在 SortableItem 内部");
  return context;
}

export interface SortableProps<T> {
  value: T[];
  /** 对象数组必须给出稳定且唯一的取键函数。 */
  getItemValue?: (item: T) => SortableValue;
  onValueChange?: (items: T[]) => void;
  orientation?: SortableOrientation;
  accessibility?: DndContextProps["accessibility"];
  children: React.ReactNode;
}

export function Sortable<T>({
  value,
  getItemValue,
  onValueChange,
  orientation = "vertical",
  accessibility,
  children,
}: SortableProps<T>) {
  const [, setActiveId] = React.useState<UniqueIdentifier | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor),
    useSensor(TouchSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const resolve = (item: T): SortableValue => (getItemValue ? getItemValue(item) : (item as unknown as SortableValue));
  const items = value.map(resolve);
  const modifiers =
    orientation === "horizontal"
      ? [restrictToHorizontalAxis, restrictToParentElement]
      : [restrictToVerticalAxis, restrictToParentElement];
  const strategy = orientation === "horizontal" ? horizontalListSortingStrategy : verticalListSortingStrategy;

  const handleDragStart = (event: DragStartEvent) => setActiveId(event.active.id);
  const handleDragEnd = (event: DragEndEvent) => {
    setActiveId(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = value.findIndex((item) => resolve(item) === active.id);
    const to = value.findIndex((item) => resolve(item) === over.id);
    if (from < 0 || to < 0) return;
    onValueChange?.(arrayMove(value, from, to));
  };

  const count = value.length;
  const announcements: Announcements = {
    onDragStart({ active }) {
      const index = items.indexOf(active.id as SortableValue);
      return "已抓起第 " + (index + 1) + " 项，共 " + count + " 项。方向键移动，空格放下，Esc 取消。";
    },
    onDragOver({ active, over }) {
      if (!over) return "当前没有可放下的位置，按 Esc 取消。";
      const activeIndex = items.indexOf(active.id as SortableValue);
      const overIndex = items.indexOf(over.id as SortableValue);
      return "第 " + (activeIndex + 1) + " 项移动到第 " + (overIndex + 1) + " 项的位置。";
    },
    onDragMove({ active, over }) {
      if (!over) return "当前没有可放下的位置，按 Esc 取消。";
      const activeIndex = items.indexOf(active.id as SortableValue);
      const overIndex = items.indexOf(over.id as SortableValue);
      return "第 " + (activeIndex + 1) + " 项正在移动到第 " + (overIndex + 1) + " 项的位置。";
    },
    onDragEnd({ active, over }) {
      const index = items.indexOf(active.id as SortableValue);
      if (!over) return "第 " + (index + 1) + " 项放下，顺序没有变化。";
      const overIndex = items.indexOf(over.id as SortableValue);
      return "第 " + (index + 1) + " 项放到了第 " + (overIndex + 1) + " 项的位置。";
    },
    onDragCancel({ active }) {
      const index = items.indexOf(active.id as SortableValue);
      return "已取消排序，第 " + (index + 1) + " 项回到原位。";
    },
  };

  const screenReaderInstructions: ScreenReaderInstructions = {
    draggable:
      orientation === "horizontal"
        ? "按空格或回车抓起一项，用左右方向键移动，再按空格放下，Esc 取消。"
        : "按空格或回车抓起一项，用上下方向键移动，再按空格放下，Esc 取消。",
  };

  return (
    <SortableRootContext.Provider value={{ items, strategy }}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={modifiers}
        accessibility={{ announcements, screenReaderInstructions, ...accessibility }}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        {children}
      </DndContext>
    </SortableRootContext.Provider>
  );
}

export interface SortableContentProps extends React.ComponentProps<"div"> {
  strategy?: SortableContextProps["strategy"];
}

export function SortableContent({ strategy, className, children, ...props }: SortableContentProps) {
  const context = useSortableRoot("SortableContent");
  return (
    <SortableContext items={context.items} strategy={strategy ?? context.strategy}>
      <div data-slot="sortable-content" className={className} {...props}>
        {children}
      </div>
    </SortableContext>
  );
}

export interface SortableItemProps extends React.ComponentProps<"div"> {
  value: SortableValue;
  /** 整块可拖动时把拖拽属性放到根节点；否则由 SortableItemHandle 承担。 */
  asHandle?: boolean;
  disabled?: boolean;
}

export function SortableItem({
  value,
  asHandle = false,
  disabled = false,
  className,
  style,
  children,
  ...props
}: SortableItemProps) {
  const generatedId = React.useId();
  const id = props.id ?? generatedId;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: value,
    disabled,
  });
  const handleProps = asHandle && !disabled ? { ...attributes, ...listeners } : undefined;

  return (
    <div
      {...props}
      {...handleProps}
      id={id}
      ref={(node) => {
        setNodeRef(node);
        if (asHandle) setActivatorNodeRef(node);
      }}
      data-slot="sortable-item"
      data-dragging={isDragging ? "" : undefined}
      style={{ transform: CSS.Translate.toString(transform), transition, ...style }}
      className={cn(
        "focus-visible:ring-ring focus-visible:ring-1 focus-visible:outline-hidden",
        asHandle && "touch-none select-none",
        asHandle && "cursor-grab data-dragging:cursor-grabbing",
        isDragging && "opacity-50",
        disabled && "pointer-events-none opacity-50",
        className,
      )}
    >
      <SortableItemContext.Provider value={{ id, attributes, listeners, setActivatorNodeRef, isDragging, disabled }}>
        {children}
      </SortableItemContext.Provider>
    </div>
  );
}

export function SortableItemHandle({ className, disabled, ...props }: React.ComponentProps<"button">) {
  const item = useSortableItem("SortableItemHandle");
  const isDisabled = Boolean(disabled) || item.disabled;
  return (
    <button
      {...props}
      {...(isDisabled ? {} : { ...item.attributes, ...item.listeners })}
      ref={(node) => {
        if (!isDisabled) item.setActivatorNodeRef(node);
      }}
      type="button"
      aria-controls={item.id}
      disabled={isDisabled}
      data-slot="sortable-item-handle"
      data-dragging={item.isDragging ? "" : undefined}
      className={cn(
        "cursor-grab select-none disabled:pointer-events-none disabled:opacity-50 data-dragging:cursor-grabbing",
        className,
      )}
    />
  );
}
