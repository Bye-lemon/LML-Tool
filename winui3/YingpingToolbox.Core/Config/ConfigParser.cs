using System.Reflection;
using Tomlyn;
using Tomlyn.Model;
using YingpingToolbox.Core.Models;
using YingpingToolbox.Core.Secrets;

namespace YingpingToolbox.Core.Config;

public static class ConfigParser
{
    public static ConfigDocument Parse(string toml, ISecretStore? secrets = null)
    {
        var document = new ConfigDocument { RawText = toml ?? "" };
        if (string.IsNullOrWhiteSpace(toml))
        {
            document.NavGroups = DefaultNavGroups();
            return document;
        }

        var model = Toml.ToModel(toml);
        ParseGeneral(model, document);
        ParseLlm(model, document);
        ParseTenants(model, document);
        ParseNav(model, document);
        ParseNetwork(model, document);
        ParseProxy(model, document);
        ParseEnv(model, document);

        secrets?.Hydrate(document);
        if (document.NavGroups.Count == 0)
        {
            document.NavGroups = DefaultNavGroups();
        }

        return document;
    }

    public static List<NavGroup> DefaultNavGroups() =>
    [
        new NavGroup
        {
            Name = "常用",
            Links =
            [
                new NavLink { Label = "Google", Url = "https://www.google.com" },
                new NavLink { Label = "GitHub", Url = "https://github.com" },
                new NavLink { Label = "Wikipedia", Url = "https://zh.wikipedia.org" },
            ],
        },
    ];

    private static void ParseGeneral(TomlTable model, ConfigDocument document)
    {
        var table = TomlAccess.GetTable(model, "general");
        if (table is null)
        {
            return;
        }

        var settings = document.General;
        settings.CloseBehavior = TomlAccess.GetString(table, "close_behavior") ?? settings.CloseBehavior;
        settings.AutostartEnabled = TomlAccess.GetBool(table, "autostart_enabled");
        settings.StartMinimized = TomlAccess.GetBool(table, "start_minimized");
        settings.ThemeMode = TomlAccess.GetString(table, "theme_mode") ?? settings.ThemeMode;
        settings.McpEnabled = TomlAccess.GetBool(table, "mcp_enabled");
        settings.McpPort = TomlAccess.GetUInt16(table, "mcp_port", settings.McpPort);
        settings.McpToolIds = table.ContainsKey("mcp_tool_ids")
            ? TomlAccess.GetStringList(table, "mcp_tool_ids")
            : null;
        settings.McpAuthToken = TomlAccess.GetString(table, "mcp_auth_token");
        settings.WebstackMirrorUrl = TomlAccess.GetString(table, "webstack_mirror_url")
            ?? settings.WebstackMirrorUrl;
        settings.WebstackSyncIntervalMinutes = TomlAccess.GetUInt32(table, "webstack_sync_interval_minutes", 0);
    }

    private static void ParseLlm(TomlTable model, ConfigDocument document)
    {
        var table = TomlAccess.GetTable(model, "llm");
        if (table is null)
        {
            return;
        }

        document.Llm.BaseUrl = TomlAccess.GetString(table, "base_url") ?? "";
        document.Llm.ApiKey = TomlAccess.GetString(table, "api_key") ?? "";
        document.Llm.Model = TomlAccess.GetString(table, "model") ?? "";
    }

    private static void ParseTenants(TomlTable model, ConfigDocument document)
    {
        var tenants = TomlAccess.GetTable(model, "tenants");
        if (tenants is null)
        {
            return;
        }

        foreach (var (tenantId, tenantTable) in TomlAccess.ChildTables(tenants))
        {
            var awsTable = TomlAccess.GetTable(tenantTable, "aws") ?? tenantTable;
            var tenant = new Ec2Tenant
            {
                TenantId = tenantId,
                Aws = new AwsCredentials
                {
                    Alias = TomlAccess.GetString(awsTable, "alias") ?? tenantId,
                    Region = TomlAccess.GetString(awsTable, "region") ?? "us-east-1",
                    AccessKeyId = TomlAccess.GetString(awsTable, "access_key_id") ?? "",
                    SecretAccessKey = TomlAccess.GetString(awsTable, "secret_access_key") ?? "",
                    SessionToken = EmptyToNull(TomlAccess.GetString(awsTable, "session_token")),
                },
            };

            var machinesTable = TomlAccess.GetTable(tenantTable, "machines");
            if (machinesTable is not null)
            {
                foreach (var (key, value) in machinesTable)
                {
                    if (TomlAccess.AsTable(value) is not { } machineTable)
                    {
                        continue;
                    }

                    var id = TomlAccess.GetString(machineTable, "id") ?? "";
                    var alias = TomlAccess.GetString(machineTable, "alias") ?? key;
                    if (string.IsNullOrWhiteSpace(id))
                    {
                        continue;
                    }

                    tenant.Machines.Add(new Ec2Machine { Key = key, Id = id, Alias = alias });
                }
            }

            document.Tenants.Add(tenant);
        }
    }

    private static void ParseNav(TomlTable model, ConfigDocument document)
    {
        var nav = TomlAccess.GetTable(model, "nav") ?? model;
        var groups = TomlAccess.AsTableArray(nav.TryGetValue("groups", out var g) ? g : null);
        if (groups is null)
        {
            return;
        }

        foreach (var groupTable in groups.OfType<TomlTable>())
        {
            var group = new NavGroup
            {
                Name = TomlAccess.GetString(groupTable, "name") ?? "",
            };
            var links = TomlAccess.AsTableArray(groupTable.TryGetValue("links", out var l) ? l : null);
            if (links is not null)
            {
                foreach (var linkTable in links.OfType<TomlTable>())
                {
                    var label = TomlAccess.GetString(linkTable, "label") ?? "";
                    var url = TomlAccess.GetString(linkTable, "url") ?? "";
                    if (string.IsNullOrWhiteSpace(label) || string.IsNullOrWhiteSpace(url))
                    {
                        continue;
                    }

                    group.Links.Add(new NavLink { Label = label, Url = url });
                }
            }

            if (!string.IsNullOrWhiteSpace(group.Name))
            {
                document.NavGroups.Add(group);
            }
        }
    }

    private static void ParseNetwork(TomlTable model, ConfigDocument document)
    {
        var network = TomlAccess.GetTable(model, "network");
        if (network is null)
        {
            return;
        }

        document.Network.DefaultInterface = TomlAccess.GetString(network, "default_interface") ?? "";
        var profiles = TomlAccess.GetTable(network, "profiles");
        if (profiles is null)
        {
            return;
        }

        foreach (var (id, table) in TomlAccess.ChildTables(profiles))
        {
            var parsed = ParseNetworkProfile(id, table);
            if (parsed is not null)
            {
                document.Network.Profiles.Add(parsed);
            }
        }
    }

    public static NetworkProfile? ParseNetworkProfile(string profileId, TomlTable table)
    {
        var name = TomlAccess.GetString(table, "name")?.Trim() ?? "";
        var mode = TomlAccess.GetString(table, "mode")?.Trim() ?? "";
        if (name.Length == 0 || (mode is not "dhcp" and not "static"))
        {
            return null;
        }

        var ip = TomlAccess.GetString(table, "ip")?.Trim() ?? "";
        var mask = TomlAccess.GetString(table, "mask")?.Trim() ?? "";
        var gateway = TomlAccess.GetString(table, "gateway")?.Trim() ?? "";
        if (mode == "static" && (ip.Length == 0 || mask.Length == 0 || gateway.Length == 0))
        {
            return null;
        }

        var (dnsDisplay, dnsServers) = ParseDns(table);
        return new NetworkProfile
        {
            ProfileId = profileId,
            Name = name,
            Mode = mode,
            Ip = mode == "static" ? ip : "",
            Mask = mode == "static" ? mask : "",
            Gateway = mode == "static" ? gateway : "",
            DnsDisplay = dnsDisplay,
            DnsServers = dnsServers,
        };
    }

    private static (string Display, IReadOnlyList<string> Servers) ParseDns(TomlTable table)
    {
        if (!table.TryGetValue("dns", out var value) || value is null)
        {
            return ("自动", []);
        }

        if (value is string s)
        {
            if (s.Equals("auto", StringComparison.OrdinalIgnoreCase) || string.IsNullOrWhiteSpace(s))
            {
                return ("自动", []);
            }

            return (s, [s]);
        }

        if (value is IEnumerable<object> arr)
        {
            var list = arr.Select(item => Convert.ToString(item) ?? "")
                .Select(item => item.Trim())
                .Where(item => item.Length > 0 && !item.Equals("auto", StringComparison.OrdinalIgnoreCase))
                .ToList();
            return list.Count == 0 ? ("自动", []) : (string.Join(", ", list), list);
        }

        return ("自动", []);
    }

    private static void ParseProxy(TomlTable model, ConfigDocument document)
    {
        var proxy = TomlAccess.GetTable(model, "proxy");
        if (proxy is null)
        {
            return;
        }

        var cfg = document.Proxy;
        cfg.BypassLocal = TomlAccess.GetBool(proxy, "bypass_local");
        cfg.DefaultServerProfile = TomlAccess.GetString(proxy, "default_server_profile")
            ?? TomlAccess.GetString(proxy, "default_profile")
            ?? "";

        if (proxy.ContainsKey("default_bypass_profiles"))
        {
            cfg.DefaultBypassProfiles = TomlAccess.GetStringList(proxy, "default_bypass_profiles");
        }
        else
        {
            var single = TomlAccess.GetString(proxy, "default_bypass_profile")?.Trim();
            if (!string.IsNullOrEmpty(single))
            {
                cfg.DefaultBypassProfiles = [single];
            }
        }

        var servers = TomlAccess.GetTable(proxy, "server_profiles") ?? TomlAccess.GetTable(proxy, "servers");
        if (servers is not null)
        {
            foreach (var (id, table) in TomlAccess.ChildTables(servers))
            {
                var name = TomlAccess.GetString(table, "name")?.Trim() ?? "";
                var server = TomlAccess.GetString(table, "server")?.Trim() ?? "";
                if (name.Length == 0 || server.Length == 0)
                {
                    continue;
                }

                cfg.ServerProfiles.Add(new ProxyServerProfile
                {
                    ProfileId = id,
                    Name = name,
                    Server = server,
                });
            }
        }

        var bypass = TomlAccess.GetTable(proxy, "bypass_profiles") ?? TomlAccess.GetTable(proxy, "bypass_groups");
        if (bypass is not null)
        {
            foreach (var (id, table) in TomlAccess.ChildTables(bypass))
            {
                var parsed = ParseBypassProfile(id, table);
                if (parsed is not null)
                {
                    cfg.BypassProfiles.Add(parsed);
                }
            }
        }

        var legacy = TomlAccess.GetTable(proxy, "profiles");
        if (legacy is not null)
        {
            foreach (var (id, table) in TomlAccess.ChildTables(legacy))
            {
                cfg.LegacyProfiles.Add(new LegacyProxyProfile
                {
                    ProfileId = id,
                    Name = TomlAccess.GetString(table, "name") ?? id,
                    ServerId = EmptyToNull(TomlAccess.GetString(table, "server_id")),
                    Server = EmptyToNull(TomlAccess.GetString(table, "server")),
                    BypassGroups = TomlAccess.GetStringList(table, "bypass_groups"),
                    Bypass = EmptyToNull(TomlAccess.GetString(table, "bypass")),
                    BypassLocal = TomlAccess.GetBool(table, "bypass_local"),
                });
            }
        }
    }

    public static ProxyBypassProfile? ParseBypassProfile(string profileId, TomlTable table)
    {
        var name = TomlAccess.GetString(table, "name")?.Trim() ?? "";
        if (name.Length == 0)
        {
            return null;
        }

        var entries = new List<ProxyBypassEntry>();
        var array = TomlAccess.AsTableArray(table.TryGetValue("entries", out var raw) ? raw : null);
        if (array is not null)
        {
            foreach (var entryTable in array.OfType<TomlTable>())
            {
                var pattern = TomlAccess.GetString(entryTable, "pattern")?.Trim() ?? "";
                if (pattern.Length == 0)
                {
                    continue;
                }

                entries.Add(new ProxyBypassEntry
                {
                    Pattern = pattern,
                    Comment = TomlAccess.GetString(entryTable, "comment")?.Trim() ?? "",
                });
            }
        }

        if (entries.Count == 0)
        {
            var legacy = TomlAccess.GetString(table, "bypass") ?? "";
            foreach (var part in SplitBypass(legacy))
            {
                entries.Add(new ProxyBypassEntry { Pattern = part });
            }
        }

        if (entries.Count == 0)
        {
            return null;
        }

        return new ProxyBypassProfile
        {
            ProfileId = profileId,
            Name = name,
            Entries = entries,
        };
    }

    public static IReadOnlyList<string> SplitBypass(string bypass) =>
        bypass.Split(';')
            .Select(s => s.Trim())
            .Where(s => s.Length > 0 && s != "<local>")
            .ToList();

    public static string BuildProxyOverride(IEnumerable<ProxyBypassEntry> entries, bool bypassLocal)
    {
        var parts = entries.Select(e => e.Pattern).Where(p => !string.IsNullOrWhiteSpace(p)).ToList();
        if (bypassLocal)
        {
            parts.Add("<local>");
        }

        return string.Join(";", parts);
    }

    public static IReadOnlyList<ProxyBypassEntry> MergeBypassEntries(
        ProxyConfig config,
        IEnumerable<string> profileIds)
    {
        var entries = new List<ProxyBypassEntry>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var rawId in profileIds)
        {
            var id = rawId.Trim();
            if (id.Length == 0)
            {
                continue;
            }

            var profile = config.BypassProfiles.FirstOrDefault(p => p.ProfileId == id)
                ?? throw new InvalidOperationException($"未找到排除 profile「{id}」");
            foreach (var entry in profile.Entries)
            {
                if (seen.Add(entry.Pattern))
                {
                    entries.Add(entry);
                }
            }
        }

        return entries;
    }

    private static void ParseEnv(TomlTable model, ConfigDocument document)
    {
        var env = TomlAccess.GetTable(model, "env");
        if (env is null)
        {
            return;
        }

        foreach (var (id, table) in TomlAccess.ChildTables(env))
        {
            var vars = TomlAccess.GetStringList(table, "vars");
            if (vars.Count == 0)
            {
                continue;
            }

            var project = new EnvProject
            {
                Id = id,
                Label = TomlAccess.GetString(table, "label") ?? id,
                Vars = vars,
                SecretVars = TomlAccess.GetStringList(table, "secret_vars"),
                Active = TomlAccess.GetString(table, "active") ?? "",
            };
            if (project.SecretVars.Count == 0)
            {
                project.SecretVars = vars.Where(SecretRules.IsSecretEnvVar).ToList();
            }

            var profiles = TomlAccess.GetTable(table, "profiles");
            if (profiles is not null)
            {
                foreach (var (profileId, profileTable) in TomlAccess.ChildTables(profiles))
                {
                    var profile = new EnvProfile
                    {
                        ProfileId = profileId,
                        Name = TomlAccess.GetString(profileTable, "name") ?? profileId,
                    };
                    foreach (var (key, value) in profileTable)
                    {
                        if (key is "name")
                        {
                            continue;
                        }

                        profile.Values[key] = Convert.ToString(value) ?? "";
                    }

                    project.Profiles.Add(profile);
                }
            }

            document.Env.Projects.Add(project);
        }
    }

    private static string? EmptyToNull(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value;
}

public static class DefaultConfig
{
    public static string Content { get; } = LoadEmbedded();

    private static string LoadEmbedded()
    {
        var assembly = typeof(DefaultConfig).GetTypeInfo().Assembly;
        using var stream = assembly.GetManifestResourceStream("YingpingToolbox.Core.Config.default-config.toml");
        if (stream is null)
        {
            return Minimal;
        }

        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    private const string Minimal = """
# 英平工具箱 / lml-tool 统一配置（~/.lml-tool/config.toml）

[general]
close_behavior = "to_tray"
autostart_enabled = false
start_minimized = false
theme_mode = "system"
mcp_enabled = false
mcp_port = 12806
""";
}

public static class SecretRules
{
    public static bool IsSecretEnvVar(string name)
    {
        var upper = name.ToUpperInvariant();
        return upper.Contains("SECRET", StringComparison.Ordinal)
            || upper.Contains("PASSWORD", StringComparison.Ordinal)
            || upper.Contains("TOKEN", StringComparison.Ordinal)
            || upper.EndsWith("_KEY", StringComparison.Ordinal)
            || upper.Contains("API_KEY", StringComparison.Ordinal);
    }
}
