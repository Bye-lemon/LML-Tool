namespace YingpingToolbox.Core.Models;

public sealed class PortListener
{
    public string Protocol { get; set; } = "TCP";
    public string LocalAddress { get; set; } = "";
    public ushort Port { get; set; }
    public uint Pid { get; set; }
    public string ProcessName { get; set; } = "";
    public string State { get; set; } = "LISTENING";
    public string? Category { get; set; }
    public string? ServiceName { get; set; }
    public string? RiskLevel { get; set; }
    public string? RiskReason { get; set; }
}

public sealed class PortLookup
{
    public ushort Port { get; set; }
    public bool InUse { get; set; }
    public List<PortListener> Listeners { get; set; } = [];
}

public sealed class KillProcessResult
{
    public bool Success { get; set; }
    public uint Pid { get; set; }
    public string Message { get; set; } = "";
}
