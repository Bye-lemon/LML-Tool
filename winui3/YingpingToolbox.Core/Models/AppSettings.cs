namespace YingpingToolbox.Core.Models;

public sealed class GeneralSettings
{
    public const string DefaultWebstackMirrorUrl =
        "https://raw.githubusercontent.com/Bye-lemon/Navi/main/exampleSite/data/webstack.yml";

    public string CloseBehavior { get; set; } = "to_tray";
    public bool AutostartEnabled { get; set; }
    public bool StartMinimized { get; set; }
    public string ThemeMode { get; set; } = "system";
    public bool McpEnabled { get; set; }
    public ushort McpPort { get; set; } = 12806;
    public List<string>? McpToolIds { get; set; }
    public bool McpToolsEc2 { get; set; } = true;
    public bool McpToolsNetwork { get; set; } = true;
    public bool McpToolsProxy { get; set; } = true;
    public string? McpAuthToken { get; set; }
    public string WebstackMirrorUrl { get; set; } = DefaultWebstackMirrorUrl;
    public uint WebstackSyncIntervalMinutes { get; set; }

    public bool CloseToTray =>
        string.Equals(CloseBehavior, "to_tray", StringComparison.OrdinalIgnoreCase);
}

public sealed class LlmSettings
{
    public string BaseUrl { get; set; } = "";
    public string ApiKey { get; set; } = "";
    public string Model { get; set; } = "";
}
