namespace YingpingToolbox.Core.Models;

public sealed class DiscoveredTool
{
    public string Name { get; set; } = "";
    public string Ecosystem { get; set; } = "";
    public string Visibility { get; set; } = "missing";
    public string? Path { get; set; }
    public string? Version { get; set; }
    public string? Hint { get; set; }
}

public sealed class PathEntryAudit
{
    public int Index { get; set; }
    public string Raw { get; set; } = "";
    public string? Expanded { get; set; }
    public bool Exists { get; set; }
    public bool IsDuplicate { get; set; }
    public int? DuplicateOfIndex { get; set; }
}

public sealed class PathLayer
{
    public string Source { get; set; } = "";
    public List<PathEntryAudit> Entries { get; set; } = [];
    public int Total => Entries.Count;
    public int DuplicateCount => Entries.Count(e => e.IsDuplicate);
    public int MissingCount => Entries.Count(e => !e.Exists);
}

public sealed class DevEnvironment
{
    public List<string> ProcessPathEntries { get; set; } = [];
    public string? UserPath { get; set; }
    public PathLayer ProcessPath { get; set; } = new() { Source = "process" };
    public PathLayer? UserPathLayer { get; set; }
    public List<DiscoveredTool> Tools { get; set; } = [];
    public List<string> Warnings { get; set; } = [];
}

public sealed class EcosystemSnapshot
{
    public string Name { get; set; } = "";
    public List<DiscoveredTool> Tools { get; set; } = [];
    public string? ProjectDir { get; set; }
    public List<string> Notes { get; set; } = [];
}
