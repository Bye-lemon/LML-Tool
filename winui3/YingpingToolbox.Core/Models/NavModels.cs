namespace YingpingToolbox.Core.Models;

public sealed class NavLink
{
    public string Label { get; set; } = "";
    public string Url { get; set; } = "";
}

public sealed class NavGroup
{
    public string Name { get; set; } = "";
    public List<NavLink> Links { get; set; } = [];
}
