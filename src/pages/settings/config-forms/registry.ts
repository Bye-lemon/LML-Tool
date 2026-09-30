import { lazy, type ComponentType, type RefAttributes } from "react";
import type { ConfigFormHandle, ConfigFormProps } from "./types";

type ConfigFormComponent = ComponentType<ConfigFormProps & RefAttributes<ConfigFormHandle>>;

const REACT_CONFIG_FORMS: Record<string, () => Promise<{ default: ConfigFormComponent }>> = {
  proxy: () => import("./ProxyConfigForm").then((m) => ({ default: m.ProxyConfigForm })),
  network: () => import("./NetworkConfigForm").then((m) => ({ default: m.NetworkConfigForm })),
  nav: () => import("./NavConfigForm").then((m) => ({ default: m.NavConfigForm })),
  ec2: () => import("./Ec2ConfigForm").then((m) => ({ default: m.Ec2ConfigForm })),
  env: () => import("./EnvConfigForm").then((m) => ({ default: m.EnvConfigForm })),
  "env-projects": () => import("./EnvProjectsConfigForm").then((m) => ({ default: m.EnvProjectsConfigForm })),
  "image-gen": () => import("./ImageGenConfigForm").then((m) => ({ default: m.ImageGenConfigForm })),
};

export const REACT_CONFIG_FORM_COMPONENTS: Record<string, ConfigFormComponent> = Object.fromEntries(
  Object.entries(REACT_CONFIG_FORMS).map(([id, loader]) => [id, lazy(loader)]),
);

function getLazyForm(featureId: string): ConfigFormComponent | null {
  const loader = REACT_CONFIG_FORMS[featureId];
  if (!loader) return null;
  return REACT_CONFIG_FORM_COMPONENTS[featureId];
}

export function getReactConfigForm(featureId: string): ConfigFormComponent | null {
  return getLazyForm(featureId);
}

export function hasReactConfigForm(featureId: string): boolean {
  return featureId in REACT_CONFIG_FORMS;
}
