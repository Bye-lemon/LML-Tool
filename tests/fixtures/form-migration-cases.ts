import { Ec2ConfigForm } from "@/pages/settings/config-forms/Ec2ConfigForm";
import { EnvConfigForm } from "@/pages/settings/config-forms/EnvConfigForm";
import { EnvProjectsConfigForm } from "@/pages/settings/config-forms/EnvProjectsConfigForm";
import { ImageGenConfigForm } from "@/pages/settings/config-forms/ImageGenConfigForm";
import { NavConfigForm } from "@/pages/settings/config-forms/NavConfigForm";
import { NetworkConfigForm } from "@/pages/settings/config-forms/NetworkConfigForm";
import { ProxyConfigForm } from "@/pages/settings/config-forms/ProxyConfigForm";

// Isolated acceptance data; never imported into production pages.
export const FORM_MIGRATION_CASES = [
  {
    id: "ec2",
    component: Ec2ConfigForm,
    initialData: {
      tenants: { one: { aws: { region: "us-east-1" }, machines: { web: { id: "i-web", alias: "Web" } } } },
    },
    field: "tenants[0].region",
    edited: "us-west-2",
    savedPath: ["tenants", "one", "aws", "region"],
  },
  {
    id: "proxy",
    component: ProxyConfigForm,
    initialData: { proxy: { server_profiles: { one: { server: "localhost:8080" } } } },
    field: "serverProfiles[0].server",
    edited: "localhost:9090",
    savedPath: ["proxy", "server_profiles", "one", "server"],
  },
  {
    id: "network",
    component: NetworkConfigForm,
    initialData: { network: { profiles: { one: { name: "Before", mode: "dhcp" } } } },
    field: "profiles[0].name",
    edited: "After",
    savedPath: ["network", "profiles", "one", "name"],
  },
  {
    id: "nav",
    component: NavConfigForm,
    initialData: { groups: [{ name: "Before", links: [{ label: "Site", url: "https://example.com" }] }] },
    field: "groups[0].name",
    edited: "After",
    savedPath: ["groups", "0", "name"],
  },
  {
    id: "image-gen",
    component: ImageGenConfigForm,
    initialData: {
      image_gen: {
        active: "one",
        services: { one: { label: "Before", base_url: "https://example.com", model: "image-model" } },
      },
    },
    field: "services[0].label",
    edited: "After",
    savedPath: ["image_gen", "services", "one", "label"],
  },
  {
    id: "env",
    component: EnvConfigForm,
    initialData: {
      env: { one: { label: "Project", vars: ["HOST"], profiles: { default: { name: "Before", HOST: "localhost" } } } },
    },
    field: "projects[0].profiles[0].name",
    edited: "After",
    savedPath: ["env", "one", "profiles", "default", "name"],
  },
  {
    id: "env-projects",
    component: EnvProjectsConfigForm,
    initialData: { projects: { one: { label: "Before", vars: ["HOST"], secret_vars: [] } } },
    field: "projects[0].label",
    edited: "After",
    savedPath: ["projects", "one", "label"],
  },
] as const;
