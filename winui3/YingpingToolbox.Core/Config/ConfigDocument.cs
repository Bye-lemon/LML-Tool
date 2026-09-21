using YingpingToolbox.Core.Models;
using YingpingToolbox.Core.Secrets;

namespace YingpingToolbox.Core.Config;

public sealed class ConfigDocument
{
    public GeneralSettings General { get; set; } = new();
    public LlmSettings Llm { get; set; } = new();
    public List<Ec2Tenant> Tenants { get; set; } = [];
    public List<NavGroup> NavGroups { get; set; } = [];
    public NetworkConfig Network { get; set; } = new();
    public ProxyConfig Proxy { get; set; } = new();
    public EnvConfig Env { get; set; } = new();
    public string RawText { get; set; } = "";

    public static ConfigDocument Empty() => new();
}

public interface IConfigStore
{
    ConfigDocument Load();
    void SaveRaw(string toml);
    void EnsureInitialized();
}

public sealed class FileConfigStore : IConfigStore
{
    private readonly AppPaths _paths;
    private readonly ISecretStore _secrets;

    public FileConfigStore(AppPaths paths, ISecretStore secrets)
    {
        _paths = paths;
        _secrets = secrets;
    }

    public void EnsureInitialized()
    {
        _paths.EnsureDirectories();
        if (!File.Exists(_paths.ConfigFile))
        {
            File.WriteAllText(_paths.ConfigFile, DefaultConfig.Content);
        }
    }

    public ConfigDocument Load()
    {
        EnsureInitialized();
        var text = File.ReadAllText(_paths.ConfigFile);
        return ConfigParser.Parse(text, _secrets);
    }

    public void SaveRaw(string toml)
    {
        EnsureInitialized();
        File.WriteAllText(_paths.ConfigFile, toml);
    }
}
