import * as React from "react";
import { Check } from "@/components/ui/fluent-icons";
import { cn } from "@/lib/utils";

type StepperOrientation = "horizontal" | "vertical";
type StepperActivation = "automatic" | "manual";
type StepDataState = "inactive" | "active" | "completed";

export interface StepperStep {
  value: string;
  completed: boolean;
  disabled: boolean;
}

interface StepperStepsApi {
  add: (value: string) => void;
  patch: (value: string, entry: Omit<StepperStep, "value">) => void;
  remove: (value: string) => void;
}

interface StepperRootContextValue {
  rootId: string;
  value: string;
  steps: StepperStep[];
  orientation: StepperOrientation;
  activationMode: StepperActivation;
  disabled: boolean;
  stepsApi: StepperStepsApi;
  select: (value: string) => void;
}

const StepperRootContext = React.createContext<StepperRootContextValue | null>(null);

function useStepperRoot(consumer: string) {
  const context = React.useContext(StepperRootContext);
  if (!context) throw new Error(consumer + " 必须放在 Stepper 内部");
  return context;
}

interface StepperItemContextValue {
  value: string;
  dataState: StepDataState;
}

const StepperItemContext = React.createContext<StepperItemContextValue | null>(null);

function useStepperItem(consumer: string) {
  const context = React.useContext(StepperItemContext);
  if (!context) throw new Error(consumer + " 必须放在 StepperItem 内部");
  return context;
}

interface StepperListContextValue {
  orientation: StepperOrientation;
  tabStop: string | undefined;
  setFocusTarget: (value: string) => void;
  moveFocus: (from: string, intent: "next" | "prev" | "first" | "last") => void;
  registerTrigger: (value: string, node: HTMLButtonElement | null) => void;
}

const StepperListContext = React.createContext<StepperListContextValue | null>(null);

function useStepperList(consumer: string) {
  const context = React.useContext(StepperListContext);
  if (!context) throw new Error(consumer + " 必须放在 StepperList 内部");
  return context;
}

function stepIds(rootId: string, value: string) {
  return {
    trigger: rootId + "-trigger-" + value,
    content: rootId + "-content-" + value,
    title: rootId + "-title-" + value,
    description: rootId + "-description-" + value,
  };
}

/** 当前步骤之前的步骤算已完成；显式的 completed 优先于顺序推断。 */
function resolveStepState(
  current: string,
  itemValue: string,
  step: StepperStep | undefined,
  steps: StepperStep[],
): StepDataState {
  if (step?.completed) return "completed";
  if (current === itemValue) return "active";
  const currentIndex = steps.findIndex((entry) => entry.value === current);
  const itemIndex = steps.findIndex((entry) => entry.value === itemValue);
  return currentIndex >= 0 && itemIndex >= 0 && itemIndex < currentIndex ? "completed" : "inactive";
}

export interface StepperProps extends React.ComponentProps<"div"> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  orientation?: StepperOrientation;
  activationMode?: StepperActivation;
  disabled?: boolean;
}

export function Stepper({
  value: valueProp,
  defaultValue = "",
  onValueChange,
  orientation = "horizontal",
  activationMode = "automatic",
  disabled = false,
  className,
  id,
  children,
  ...props
}: StepperProps) {
  const generatedId = React.useId();
  const rootId = id ?? generatedId;
  const controlled = valueProp !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = React.useState(defaultValue);
  const value = controlled ? valueProp : uncontrolledValue;
  const [steps, setSteps] = React.useState<StepperStep[]>([]);
  const [stepsApi] = React.useState<StepperStepsApi>(() => ({
    add: (next) =>
      setSteps((previous) =>
        previous.some((step) => step.value === next)
          ? previous
          : previous.concat({ value: next, completed: false, disabled: false }),
      ),
    patch: (next, entry) =>
      setSteps((previous) => {
        const index = previous.findIndex((step) => step.value === next);
        if (index < 0) return previous;
        const current = previous[index];
        if (current.completed === entry.completed && current.disabled === entry.disabled) return previous;
        const updated = previous.slice();
        updated[index] = { ...current, ...entry };
        return updated;
      }),
    remove: (next) => setSteps((previous) => previous.filter((step) => step.value !== next)),
  }));

  const contextValue: StepperRootContextValue = {
    rootId,
    value,
    steps,
    orientation,
    activationMode,
    disabled,
    stepsApi,
    select: (next) => {
      if (next === value) return;
      const step = steps.find((entry) => entry.value === next);
      if (!step || step.disabled) return;
      if (!controlled) setUncontrolledValue(next);
      onValueChange?.(next);
    },
  };

  return (
    <StepperRootContext.Provider value={contextValue}>
      <div
        id={rootId}
        data-slot="stepper"
        className={cn("flex min-w-0 gap-6", orientation === "horizontal" ? "w-full flex-col" : "flex-row", className)}
        {...props}
      >
        {children}
      </div>
    </StepperRootContext.Provider>
  );
}

export function StepperList({ className, children, ...props }: React.ComponentProps<"div">) {
  const root = useStepperRoot("StepperList");
  const nodes = React.useRef(new Map<string, HTMLButtonElement>());
  const [focusTarget, setFocusTarget] = React.useState<string | null>(null);
  const enabled = root.steps.filter((step) => !step.disabled).map((step) => step.value);
  const tabStop =
    focusTarget && enabled.includes(focusTarget) ? focusTarget : enabled.includes(root.value) ? root.value : enabled[0];

  const listContext: StepperListContextValue = {
    orientation: root.orientation,
    tabStop,
    setFocusTarget,
    registerTrigger: (stepValue, node) => {
      if (node) nodes.current.set(stepValue, node);
      else nodes.current.delete(stepValue);
    },
    moveFocus: (from, intent) => {
      if (enabled.length === 0) return;
      const index = enabled.indexOf(from);
      let targetIndex: number;
      if (intent === "first") targetIndex = 0;
      else if (intent === "last") targetIndex = enabled.length - 1;
      else if (index < 0) return;
      else targetIndex = intent === "next" ? Math.min(index + 1, enabled.length - 1) : Math.max(index - 1, 0);
      const target = enabled[targetIndex];
      if (!target || target === from) return;
      nodes.current.get(target)?.focus();
      setFocusTarget(target);
    },
  };

  return (
    <div
      role="tablist"
      aria-orientation={root.orientation}
      data-slot="stepper-list"
      className={cn(
        "flex min-w-0 outline-none",
        root.orientation === "horizontal"
          ? "bg-card/60 w-full flex-row items-center gap-1 rounded-lg border p-1"
          : "flex-col items-start gap-1",
        className,
      )}
      {...props}
    >
      <StepperListContext.Provider value={listContext}>{children}</StepperListContext.Provider>
    </div>
  );
}

export interface StepperItemProps extends React.ComponentProps<"div"> {
  value: string;
  completed?: boolean;
  disabled?: boolean;
}

export function StepperItem({
  value: itemValue,
  completed = false,
  disabled = false,
  className,
  children,
  ...props
}: StepperItemProps) {
  const root = useStepperRoot("StepperItem");
  const { stepsApi } = root;

  // 顺序只跟挂载顺序有关，因此增删与属性更新分成两个 effect，避免改 disabled 时把步骤挪到末尾。
  React.useEffect(() => {
    stepsApi.add(itemValue);
    return () => stepsApi.remove(itemValue);
  }, [stepsApi, itemValue]);

  React.useEffect(() => {
    stepsApi.patch(itemValue, { completed, disabled });
  }, [stepsApi, itemValue, completed, disabled]);

  const step = root.steps.find((entry) => entry.value === itemValue);
  const dataState = resolveStepState(root.value, itemValue, step, root.steps);

  return (
    <div
      data-slot="stepper-item"
      data-state={dataState}
      data-disabled={step?.disabled ? "" : undefined}
      className={cn(
        "relative flex min-w-0 items-center",
        root.orientation === "horizontal" ? "flex-1 flex-row" : "flex-col",
        className,
      )}
      {...props}
    >
      <StepperItemContext.Provider value={{ value: itemValue, dataState }}>{children}</StepperItemContext.Provider>
    </div>
  );
}

export function StepperTrigger({
  className,
  disabled,
  children,
  onClick,
  onFocus,
  onKeyDown,
  ...props
}: React.ComponentProps<"button">) {
  const root = useStepperRoot("StepperTrigger");
  const item = useStepperItem("StepperTrigger");
  const list = useStepperList("StepperTrigger");
  const step = root.steps.find((entry) => entry.value === item.value);
  const index = root.steps.findIndex((entry) => entry.value === item.value);
  const isDisabled = Boolean(disabled) || Boolean(step?.disabled) || root.disabled;
  const ids = stepIds(root.rootId, item.value);

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || isDisabled) return;
    root.select(item.value);
  };

  const handleFocus = (event: React.FocusEvent<HTMLButtonElement>) => {
    onFocus?.(event);
    if (event.defaultPrevented || event.target !== event.currentTarget) return;
    list.setFocusTarget(item.value);
    if (!isDisabled && root.activationMode === "automatic") root.select(item.value);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!isDisabled) root.select(item.value);
      return;
    }
    const horizontal = list.orientation === "horizontal";
    const nextKey = horizontal ? "ArrowRight" : "ArrowDown";
    const previousKey = horizontal ? "ArrowLeft" : "ArrowUp";
    if (event.key === nextKey || event.key === previousKey) {
      event.preventDefault();
      list.moveFocus(item.value, event.key === nextKey ? "next" : "prev");
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      list.moveFocus(item.value, event.key === "Home" ? "first" : "last");
    }
  };

  return (
    <button
      {...props}
      ref={(node) => list.registerTrigger(item.value, node)}
      id={ids.trigger}
      type="button"
      role="tab"
      aria-controls={ids.content}
      aria-selected={item.dataState === "active"}
      aria-current={item.dataState === "active" ? "step" : props["aria-current"]}
      aria-posinset={index >= 0 ? index + 1 : undefined}
      aria-setsize={root.steps.length}
      data-state={item.dataState}
      disabled={isDisabled}
      tabIndex={list.tabStop === item.value ? 0 : -1}
      className={cn(
        "focus-windows group hover:bg-control-hover data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=completed]:text-foreground disabled:text-text-disabled inline-flex min-h-10 w-full min-w-0 items-center justify-start gap-2.5 rounded-md px-3 py-1.5 text-left transition-colors outline-none disabled:pointer-events-none disabled:opacity-60 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      onClick={handleClick}
      onFocus={handleFocus}
      onKeyDown={handleKeyDown}
    >
      {children}
    </button>
  );
}

export interface StepperIndicatorProps extends Omit<React.ComponentProps<"div">, "children"> {
  children?: React.ReactNode | ((state: StepDataState) => React.ReactNode);
}

export function StepperIndicator({ className, children, ...props }: StepperIndicatorProps) {
  const root = useStepperRoot("StepperIndicator");
  const item = useStepperItem("StepperIndicator");
  const index = root.steps.findIndex((entry) => entry.value === item.value);
  const content =
    typeof children === "function"
      ? children(item.dataState)
      : (children ?? (item.dataState === "completed" ? <Check className="size-4" /> : index + 1));
  return (
    <div
      data-slot="stepper-indicator"
      data-state={item.dataState}
      className={cn(
        "border-border text-muted-foreground data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=completed]:border-primary/40 data-[state=completed]:bg-primary/10 data-[state=completed]:text-primary flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums transition-colors",
        className,
      )}
      {...props}
    >
      {content}
    </div>
  );
}

export interface StepperSeparatorProps extends React.ComponentProps<"div"> {
  forceMount?: boolean;
}

export function StepperSeparator({ className, forceMount = false, ...props }: StepperSeparatorProps) {
  const root = useStepperRoot("StepperSeparator");
  const item = useStepperItem("StepperSeparator");
  const index = root.steps.findIndex((entry) => entry.value === item.value);
  if (!forceMount && index >= 0 && index === root.steps.length - 1) return null;
  const state = item.dataState === "active" ? "inactive" : item.dataState;
  return (
    <div
      role="separator"
      aria-hidden="true"
      aria-orientation={root.orientation}
      data-slot="stepper-separator"
      data-state={state}
      className={cn(
        "bg-border data-[state=completed]:bg-primary transition-colors",
        root.orientation === "horizontal" ? "h-px flex-1" : "h-10 w-px",
        className,
      )}
      {...props}
    />
  );
}

export function StepperTitle({ className, ...props }: React.ComponentProps<"span">) {
  const root = useStepperRoot("StepperTitle");
  const item = useStepperItem("StepperTitle");
  return (
    <span
      id={stepIds(root.rootId, item.value).title}
      data-slot="stepper-title"
      className={cn("text-sm font-medium", className)}
      {...props}
    />
  );
}

export function StepperDescription({ className, ...props }: React.ComponentProps<"span">) {
  const root = useStepperRoot("StepperDescription");
  const item = useStepperItem("StepperDescription");
  return (
    <span
      id={stepIds(root.rootId, item.value).description}
      data-slot="stepper-description"
      className={cn("text-muted-foreground text-xs", className)}
      {...props}
    />
  );
}

export interface StepperContentProps extends React.ComponentProps<"div"> {
  value: string;
  forceMount?: boolean;
}

export function StepperContent({ value: contentValue, forceMount = false, className, ...props }: StepperContentProps) {
  const root = useStepperRoot("StepperContent");
  const active = contentValue === root.value;
  if (!active && !forceMount) return null;
  const ids = stepIds(root.rootId, contentValue);
  return (
    <div
      {...props}
      id={ids.content}
      role="tabpanel"
      aria-labelledby={ids.trigger}
      data-slot="stepper-content"
      data-state={active ? "active" : "inactive"}
      className={cn("min-w-0 flex-1 outline-none", className)}
    />
  );
}
