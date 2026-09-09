export interface CliParityRow {
  feature: string;
  cli: string;
  gui: string;
  notes?: string;
}

export const CLI_PARITY_ROWS: CliParityRow[] = [
  { feature: "EC2 列出租户", cli: "lml-tool ec2 list-tenants", gui: "EC2 页租户下拉", notes: "GUI 自动加载" },
  { feature: "EC2 列出实例", cli: "lml-tool ec2 list-instances --tenant …", gui: "EC2 实例表格", notes: "—" },
  { feature: "EC2 开机/关机/重启", cli: "start / stop / reboot", gui: "EC2 行内操作", notes: "GUI 含确认弹窗" },
  { feature: "网络接口列表", cli: "lml-tool network interfaces", gui: "网络页", notes: "—" },
  { feature: "网络 profile 列表", cli: "lml-tool network profiles", gui: "网络页 profile 卡片", notes: "—" },
  { feature: "应用网络 profile", cli: "network apply --profile …", gui: "网络页「应用」", notes: "CLI 可 --interface" },
  { feature: "代理 profile", cli: "lml-tool proxy profiles", gui: "网络页代理区", notes: "—" },
  { feature: "应用/关闭代理", cli: "proxy apply / disable / state", gui: "网络页代理操作", notes: "—" },
  { feature: "环境变量状态", cli: "lml-tool env state", gui: "环境变量页", notes: "—" },
  { feature: "应用 env profile", cli: "env apply --manager … --profile …", gui: "环境变量页应用", notes: "—" },
  { feature: "配置目录", cli: "lml-tool config path", gui: "设置 · 数据与存储", notes: "—" },
  { feature: "初始化配置", cli: "lml-tool config init", gui: "设置 · 备份与恢复", notes: "GUI 无一键 init" },
  { feature: "配置备份导入导出", cli: "config backup export/import", gui: "设置 · 备份与恢复", notes: "—" },
  { feature: "PDF / Base64 / 导航", cli: "—", gui: "对应工具页", notes: "仅 GUI" },
  { feature: "MCP / AI 集成", cli: "—", gui: "设置 · AI 与集成", notes: "仅 GUI" },
  { feature: "操作日志 / 健康检查", cli: "—", gui: "设置 · 诊断与日志", notes: "仅 GUI" },
  { feature: "诊断包导出", cli: "—", gui: "设置 · 诊断与日志 · 健康检查", notes: "仅 GUI" },
];
