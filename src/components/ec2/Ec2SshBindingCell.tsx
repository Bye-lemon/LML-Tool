import { Badge } from "@/components/ui/badge";
import { bindingBadge, bindingState } from "@/lib/ec2-ssh";
import type { Ec2SshBinding } from "@/types/ec2-ssh";

interface Ec2SshBindingCellProps {
  binding?: Ec2SshBinding;
  row: { key: string; state: string; ip: string; privateIp?: string };
  hostName: string | null;
  onOpen: () => void;
}

/** 绑定徽标：私有来源用列表里的私网地址，不再逐行查详情。 */
export function Ec2SshBindingCell({ binding, row, hostName, onOpen }: Ec2SshBindingCellProps) {
  if (!binding) {
    return (
      <button
        type="button"
        className="text-primary focus-windows rounded text-xs underline-offset-2 hover:underline"
        onClick={onOpen}
      >
        绑定 SSH 主机…
      </button>
    );
  }
  const sourceIp = binding.source === "private" ? row.privateIp || row.ip : row.ip;
  const state = bindingState(binding, { state: row.state, ip: sourceIp }, hostName);
  const badge = bindingBadge(state);
  return (
    <button
      type="button"
      className="focus-windows flex max-w-full items-center gap-1.5 rounded text-left"
      onClick={onOpen}
    >
      <Badge variant={badge.variant}>{badge.label}</Badge>
      <span className="text-muted-foreground truncate font-mono text-xs">{binding.sshHost}</span>
    </button>
  );
}
