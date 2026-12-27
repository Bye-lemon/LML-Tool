import type { Ref } from "react";
import type { z } from "zod";
import type {
  proxyServerSchema,
  bypassEntrySchema,
  bypassProfileSchema,
  networkProfileSchema,
  navLinkSchema,
  navGroupSchema,
  ec2MachineSchema,
  ec2TenantSchema,
  envProfileSchema,
  envProjectSchema,
  envProjectDefSchema,
  imageGenServiceSchema,
} from "./schemas";
export type { ProxyFormValues } from "./schemas";

export interface ConfigFormHandle {
  isDirty?: () => boolean;
  markSaved?: () => void;
  getValue: () => Record<string, unknown>;
}

export interface ConfigFormProps {
  initialData: Record<string, unknown>;
  onDirtyChange?: (dirty: boolean) => void;
  ref?: Ref<ConfigFormHandle>;
}

export type ProxyServerRow = z.infer<typeof proxyServerSchema>;
export type BypassEntryRow = z.infer<typeof bypassEntrySchema>;
export type BypassProfileRow = z.infer<typeof bypassProfileSchema>;
export type NetworkProfileRow = z.infer<typeof networkProfileSchema>;
export type NavLinkRow = z.infer<typeof navLinkSchema>;
export type NavGroupRow = z.infer<typeof navGroupSchema>;
export type Ec2MachineRow = z.infer<typeof ec2MachineSchema>;
export type Ec2TenantRow = z.infer<typeof ec2TenantSchema>;
export type EnvProfileRow = z.infer<typeof envProfileSchema>;
export type EnvProjectRow = z.infer<typeof envProjectSchema>;
export type EnvProjectDefRow = z.infer<typeof envProjectDefSchema>;
export type ImageGenServiceRow = z.infer<typeof imageGenServiceSchema>;
