namespace YingpingToolbox.Core.Models;

public sealed class EnvConfig
{
    public List<EnvProject> Projects { get; set; } = [];
}

public sealed class EnvProject
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public List<string> Vars { get; set; } = [];
    public List<string> SecretVars { get; set; } = [];
    public string Active { get; set; } = "";
    public List<EnvProfile> Profiles { get; set; } = [];

    public bool IsSecret(string varName) =>
        SecretVars.Contains(varName, StringComparer.OrdinalIgnoreCase);
}

public sealed class EnvProfile
{
    public string ProfileId { get; set; } = "";
    public string Name { get; set; } = "";
    public Dictionary<string, string> Values { get; set; } = new(StringComparer.OrdinalIgnoreCase);

    public string Summary =>
        string.Join(", ", Values.Where(kv => kv.Key != "name" && !string.IsNullOrWhiteSpace(kv.Value))
            .Select(kv => $"{kv.Key}={kv.Value}"));
}

public sealed class EnvVarState
{
    public string Name { get; set; } = "";
    public string Value { get; set; } = "";
    public bool Persisted { get; set; }
}

public sealed class ManagerEnvState
{
    public string Manager { get; set; } = "";
    public List<EnvVarState> EnvVars { get; set; } = [];
    public string EffectiveValue { get; set; } = "";
    public string EffectiveSource { get; set; } = "";
    public string ActiveProfileId { get; set; } = "";
    public string? MatchedProfileId { get; set; }
}
