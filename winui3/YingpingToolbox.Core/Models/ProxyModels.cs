namespace YingpingToolbox.Core.Models;

public sealed class ProxyConfig
{
    public string DefaultServerProfile { get; set; } = "";
    public List<string> DefaultBypassProfiles { get; set; } = [];
    public bool BypassLocal { get; set; }
    public List<ProxyServerProfile> ServerProfiles { get; set; } = [];
    public List<ProxyBypassProfile> BypassProfiles { get; set; } = [];
    public List<LegacyProxyProfile> LegacyProfiles { get; set; } = [];
}

public sealed class ProxyServerProfile
{
    public string ProfileId { get; set; } = "";
    public string Name { get; set; } = "";
    public string Server { get; set; } = "";
}

public sealed class ProxyBypassEntry
{
    public string Pattern { get; set; } = "";
    public string Comment { get; set; } = "";
}

public sealed class ProxyBypassProfile
{
    public string ProfileId { get; set; } = "";
    public string Name { get; set; } = "";
    public List<ProxyBypassEntry> Entries { get; set; } = [];

    public string BypassDisplay =>
        string.Join("; ", Entries.Select(e => e.Pattern).Where(p => !string.IsNullOrWhiteSpace(p)));
}

public sealed class LegacyProxyProfile
{
    public string ProfileId { get; set; } = "";
    public string Name { get; set; } = "";
    public string? ServerId { get; set; }
    public string? Server { get; set; }
    public List<string> BypassGroups { get; set; } = [];
    public string? Bypass { get; set; }
    public bool BypassLocal { get; set; }
}

public sealed class CurrentProxyState
{
    public bool Enabled { get; set; }
    public string Server { get; set; } = "";
    public string OverrideList { get; set; } = "";
}
