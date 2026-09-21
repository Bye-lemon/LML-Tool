using YingpingToolbox.Core.Config;
using YingpingToolbox.Core.Models;

namespace YingpingToolbox.Core.Secrets;

public interface ISecretStore
{
    string? Get(string key);
    void Set(string key, string? value);
    void Hydrate(ConfigDocument document);
}

public sealed class MemorySecretStore : ISecretStore
{
    private readonly Dictionary<string, string> _values = new(StringComparer.OrdinalIgnoreCase);

    public string? Get(string key) =>
        _values.TryGetValue(key, out var value) ? value : null;

    public void Set(string key, string? value)
    {
        if (string.IsNullOrEmpty(value))
        {
            _values.Remove(key);
            return;
        }

        _values[key] = value;
    }

    public void Hydrate(ConfigDocument document)
    {
        foreach (var tenant in document.Tenants)
        {
            tenant.Aws.SecretAccessKey = Get($"tenants.{tenant.TenantId}.aws.secret_access_key")
                ?? tenant.Aws.SecretAccessKey;
            tenant.Aws.SessionToken = Get($"tenants.{tenant.TenantId}.aws.session_token")
                ?? tenant.Aws.SessionToken;
        }

        document.Llm.ApiKey = Get("llm.api_key") ?? document.Llm.ApiKey;
        document.General.McpAuthToken = Get("general.mcp_auth_token") ?? document.General.McpAuthToken;

        foreach (var project in document.Env.Projects)
        {
            foreach (var profile in project.Profiles)
            {
                foreach (var secret in project.SecretVars)
                {
                    var stored = Get($"env.{project.Id}.{profile.ProfileId}.{secret}");
                    if (!string.IsNullOrEmpty(stored))
                    {
                        profile.Values[secret] = stored;
                    }
                }
            }
        }
    }
}
