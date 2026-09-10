import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogBody,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ModalMessageBody } from "@/lib/modal-message";
import type { Ec2Detail, ModalOptions, ModalsApi } from "@/types/modals";

type QueueItem =
  | { kind: "confirm"; title: string; message: string; options?: ModalOptions; resolve: (v: boolean) => void }
  | { kind: "alert"; title: string; message: string; options?: ModalOptions; resolve: () => void }
  | { kind: "prompt"; title: string; message: string; options?: ModalOptions; resolve: (v: string | null) => void }
  | { kind: "ec2-detail"; detail: Ec2Detail; resolve: () => void };

const ModalsContext = createContext<ModalsApi | null>(null);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [promptValue, setPromptValue] = useState("");

  const current = queue[0] ?? null;

  const pop = useCallback((result?: unknown) => {
    setQueue((q) => {
      const [head, ...rest] = q;
      if (!head) return q;
      if (head.kind === "confirm") head.resolve(!!result);
      else if (head.kind === "alert") head.resolve();
      else if (head.kind === "prompt") head.resolve(typeof result === "string" ? result : null);
      else if (head.kind === "ec2-detail") head.resolve();
      return rest;
    });
  }, []);

  const api = useMemo<ModalsApi>(
    () => ({
      showConfirm: (title, message, options) =>
        new Promise((resolve) => setQueue((q) => [...q, { kind: "confirm", title, message, options, resolve }])),
      showAlert: (title, message, options) =>
        new Promise((resolve) => setQueue((q) => [...q, { kind: "alert", title, message, options, resolve }])),
      showPrompt: (title, message, options) =>
        new Promise((resolve) => {
          setPromptValue(options?.value ?? "");
          setQueue((q) => [...q, { kind: "prompt", title, message, options, resolve }]);
        }),
      showEc2Detail: (detail) =>
        new Promise((resolve) => setQueue((q) => [...q, { kind: "ec2-detail", detail, resolve }])),
    }),
    [],
  );

  return (
    <ModalsContext.Provider value={api}>
      {children}
      {current?.kind === "confirm" && (
        <AlertDialog open onOpenChange={(o) => !o && pop(false)}>
          <AlertDialogContent className="max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle>{current.title}</AlertDialogTitle>
            </AlertDialogHeader>
            <AlertDialogBody>
              <AlertDialogDescription asChild>
                <ModalMessageBody message={current.message} />
              </AlertDialogDescription>
            </AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => pop(false)}>{current.options?.cancelText ?? "取消"}</AlertDialogCancel>
              <AlertDialogAction
                className={current.options?.danger ? "bg-destructive hover:bg-destructive/90" : ""}
                onClick={() => pop(true)}
              >
                {current.options?.confirmText ?? "确定"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {current?.kind === "alert" && (
        <AlertDialog open onOpenChange={() => pop()}>
          <AlertDialogContent className="max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle>{current.title}</AlertDialogTitle>
            </AlertDialogHeader>
            <AlertDialogBody>
              <AlertDialogDescription asChild>
                <ModalMessageBody message={current.message} />
              </AlertDialogDescription>
            </AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogAction onClick={() => pop()}>{current.options?.okText ?? "确定"}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {current?.kind === "prompt" && (
        <Dialog open onOpenChange={(o) => !o && pop(null)}>
          <DialogContent size="compact">
            <DialogHeader>
              <DialogTitle>{current.title}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <DialogDescription asChild>
                <ModalMessageBody message={current.message} />
              </DialogDescription>
              <Input
                // Prompt dialogs: focus input on open for keyboard-first entry
                // eslint-disable-next-line jsx-a11y/no-autofocus
                autoFocus
                value={promptValue}
                placeholder={current.options?.placeholder}
                onChange={(e) => setPromptValue(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && pop(promptValue)}
              />
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={() => pop(null)}>
                {current.options?.cancelText ?? "取消"}
              </Button>
              <Button onClick={() => pop(promptValue)}>{current.options?.confirmText ?? "确定"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {current?.kind === "ec2-detail" && (
        <Dialog open onOpenChange={() => pop()}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {current.detail.alias} — {current.detail.id}
              </DialogTitle>
            </DialogHeader>
            <DialogBody>
              <dl className="grid gap-2 text-sm">
                {[
                  ["状态", current.detail.state],
                  ["内部 IP", current.detail.private_ip],
                  ["公网 IP", current.detail.public_ip],
                  ["实例类型", current.detail.type],
                  ["可用区", current.detail.availability_zone],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="tabular-nums">{v}</dd>
                  </div>
                ))}
                <div>
                  <dt className="text-muted-foreground mb-1">安全组</dt>
                  <dd className="flex flex-wrap gap-1">
                    {(current.detail.security_groups?.length ? current.detail.security_groups : ["-"]).map((sg) => (
                      <Badge key={sg} variant="secondary">
                        {sg}
                      </Badge>
                    ))}
                  </dd>
                </div>
              </dl>
            </DialogBody>
            <DialogFooter>
              <Button onClick={() => pop()}>关闭</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </ModalsContext.Provider>
  );
}

export function useModals() {
  const ctx = useContext(ModalsContext);
  if (!ctx) throw new Error("useModals must be used within ConfirmProvider");
  return ctx;
}
