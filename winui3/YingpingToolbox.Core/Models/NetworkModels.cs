namespace YingpingToolbox.Core.Models;

public sealed class NetworkConfig
{
    public string DefaultInterface { get; set; } = "";
    public List<NetworkProfile> Profiles { get; set; } = [];
}

public sealed class NetworkProfile
{
    public string ProfileId { get; set; } = "";
    public string Name { get; set; } = "";
    public string Mode { get; set; } = "";
    public string Ip { get; set; } = "";
    public string Mask { get; set; } = "";
    public string Gateway { get; set; } = "";
    public string DnsDisplay { get; set; } = "自动";
    public IReadOnlyList<string> DnsServers { get; set; } = [];
    public bool DnsAuto => DnsServers.Count == 0;

    public bool IsDhcp => string.Equals(Mode, "dhcp", StringComparison.OrdinalIgnoreCase);
    public bool IsStatic => string.Equals(Mode, "static", StringComparison.OrdinalIgnoreCase);
}
