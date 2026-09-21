using Xunit;
using YingpingToolbox.Core.Config;
using YingpingToolbox.Core.Models;
using YingpingToolbox.Core.Secrets;
using YingpingToolbox.Core.Services;
using YingpingToolbox.Core.Windows;

namespace YingpingToolbox.Core.Tests;

public class ConfigParserTests
{
    [Fact]
    public void Parses_network_dhcp_and_static_profiles()
    {
        var doc = ConfigParser.Parse("""
            [network.profiles.dhcp]
            name = "自动获取 IP（办公网）"
            mode = "dhcp"
            dns = "auto"

            [network.profiles.lab]
            name = "实验室固定 IP"
            mode = "static"
            ip = "192.168.10.100"
            mask = "255.255.255.0"
            gateway = "192.168.10.1"
            dns = ["8.8.8.8", "114.114.114.114"]
            """);

        Assert.Equal(2, doc.Network.Profiles.Count);
        var dhcp = Assert.Single(doc.Network.Profiles, p => p.ProfileId == "dhcp");
        Assert.True(dhcp.IsDhcp);
        Assert.Equal("自动", dhcp.DnsDisplay);
        Assert.Empty(dhcp.DnsServers);

        var lab = Assert.Single(doc.Network.Profiles, p => p.ProfileId == "lab");
        Assert.True(lab.IsStatic);
        Assert.Equal("192.168.10.100", lab.Ip);
        Assert.Equal("8.8.8.8, 114.114.114.114", lab.DnsDisplay);
        Assert.Equal(["8.8.8.8", "114.114.114.114"], lab.DnsServers);
    }

    [Fact]
    public void Ignores_static_profile_missing_gateway()
    {
        var doc = ConfigParser.Parse("""
            [network.profiles.bad]
            name = "残缺"
            mode = "static"
            ip = "10.0.0.2"
            mask = "255.255.255.0"
            """);
        Assert.Empty(doc.Network.Profiles);
    }

    [Fact]
    public void Parses_proxy_server_and_bypass_profiles()
    {
        var doc = ConfigParser.Parse("""
            [proxy]
            default_server_profile = "clash"
            default_bypass_profiles = ["local", "company"]
            bypass_local = true

            [proxy.server_profiles.clash]
            name = "Clash 本地"
            server = "127.0.0.1:7890"

            [proxy.bypass_profiles.local]
            name = "本地网络"
            [[proxy.bypass_profiles.local.entries]]
            pattern = "localhost"
            comment = "本机"
            [[proxy.bypass_profiles.local.entries]]
            pattern = "127.*"
            """);

        Assert.Equal("clash", doc.Proxy.DefaultServerProfile);
        Assert.True(doc.Proxy.BypassLocal);
        Assert.Equal(["local", "company"], doc.Proxy.DefaultBypassProfiles);
        var server = Assert.Single(doc.Proxy.ServerProfiles);
        Assert.Equal("127.0.0.1:7890", server.Server);
        var bypass = Assert.Single(doc.Proxy.BypassProfiles);
        Assert.Equal("localhost; 127.*", bypass.BypassDisplay);
    }

    [Fact]
    public void Parses_legacy_proxy_profiles_and_single_default_bypass()
    {
        var doc = ConfigParser.Parse("""
            [proxy]
            default_profile = "corp"
            default_bypass_profile = "lan"

            [proxy.profiles.corp]
            name = "公司"
            server = "proxy.company.com:8080"
            bypass = "localhost;127.*;<local>"
            bypass_local = true
            """);

        Assert.Equal("corp", doc.Proxy.DefaultServerProfile);
        Assert.Equal(["lan"], doc.Proxy.DefaultBypassProfiles);
        var legacy = Assert.Single(doc.Proxy.LegacyProfiles);
        Assert.Equal("proxy.company.com:8080", legacy.Server);
        Assert.Equal(["localhost", "127.*"], ConfigParser.SplitBypass(legacy.Bypass!));
    }

    [Fact]
    public void Merge_bypass_dedupes_patterns()
    {
        var config = ConfigParser.Parse("""
            [proxy.bypass_profiles.a]
            name = "A"
            [[proxy.bypass_profiles.a.entries]]
            pattern = "localhost"
            [proxy.bypass_profiles.b]
            name = "B"
            [[proxy.bypass_profiles.b.entries]]
            pattern = "localhost"
            [[proxy.bypass_profiles.b.entries]]
            pattern = "10.*"
            """).Proxy;

        var merged = ConfigParser.MergeBypassEntries(config, ["a", "b"]);
        Assert.Equal(["localhost", "10.*"], merged.Select(e => e.Pattern).ToArray());
        Assert.Equal("localhost;10.*;<local>", ConfigParser.BuildProxyOverride(merged, bypassLocal: true));
    }

    [Fact]
    public void Merge_bypass_throws_on_unknown_profile()
    {
        var config = new ProxyConfig();
        var ex = Assert.Throws<InvalidOperationException>(() => ConfigParser.MergeBypassEntries(config, ["missing"]));
        Assert.Contains("missing", ex.Message);
    }

    [Fact]
    public void Parses_env_projects_and_infers_secret_vars()
    {
        var doc = ConfigParser.Parse("""
            [env.npm]
            label = "NPM"
            vars = ["NPM_CONFIG_REGISTRY"]
            active = "npmmirror"
            [env.npm.profiles.npmmirror]
            name = "npmmirror"
            NPM_CONFIG_REGISTRY = "https://registry.npmmirror.com"

            [env.openai]
            vars = ["OPENAI_API_KEY", "OPENAI_BASE_URL"]
            [env.openai.profiles.official]
            name = "官方"
            OPENAI_API_KEY = ""
            OPENAI_BASE_URL = "https://api.openai.com/v1"
            """);

        Assert.Equal(2, doc.Env.Projects.Count);
        var npm = Assert.Single(doc.Env.Projects, p => p.Id == "npm");
        Assert.Equal("npmmirror", npm.Active);
        Assert.Equal("https://registry.npmmirror.com", npm.Profiles[0].Values["NPM_CONFIG_REGISTRY"]);
        var openai = Assert.Single(doc.Env.Projects, p => p.Id == "openai");
        Assert.Contains("OPENAI_API_KEY", openai.SecretVars);
        Assert.True(SecretRules.IsSecretEnvVar("OPENAI_API_KEY"));
        Assert.False(SecretRules.IsSecretEnvVar("OPENAI_BASE_URL"));
    }

    [Fact]
    public void Parses_ec2_tenants_and_nav_groups()
    {
        var doc = ConfigParser.Parse("""
            [tenants.work.aws]
            alias = "公司账号"
            region = "ap-northeast-1"
            access_key_id = "AKIA"
            secret_access_key = "secret"
            [tenants.work.machines.web]
            id = "i-0123456789abcdef0"
            alias = "生产 Web"

            [[nav.groups]]
            name = "常用"
            [[nav.groups.links]]
            label = "Google"
            url = "https://www.google.com"
            """);

        var tenant = Assert.Single(doc.Tenants);
        Assert.Equal("work", tenant.TenantId);
        Assert.Equal("ap-northeast-1", tenant.Aws.Region);
        Assert.Equal("i-0123456789abcdef0", Assert.Single(tenant.Machines).Id);
        var group = Assert.Single(doc.NavGroups);
        Assert.Equal("Google", Assert.Single(group.Links).Label);
    }

    [Fact]
    public void Empty_nav_falls_back_to_defaults()
    {
        var doc = ConfigParser.Parse("[general]\ntheme_mode = \"dark\"");
        Assert.Equal("dark", doc.General.ThemeMode);
        Assert.NotEmpty(doc.NavGroups);
        Assert.Contains(doc.NavGroups[0].Links, l => l.Label == "Google");
    }

    [Fact]
    public void Default_config_resource_parses()
    {
        var doc = ConfigParser.Parse(DefaultConfig.Content);
        Assert.Equal("to_tray", doc.General.CloseBehavior);
        Assert.Contains(doc.Network.Profiles, p => p.ProfileId == "dhcp");
        Assert.Contains(doc.Proxy.ServerProfiles, p => p.ProfileId == "clash");
        Assert.Contains(doc.Env.Projects, p => p.Id == "npm");
        Assert.Contains(doc.NavGroups, g => g.Name == "常用");
    }

    [Fact]
    public void Secret_store_hydrates_empty_toml_fields()
    {
        var secrets = new MemorySecretStore();
        secrets.Set("tenants.work.aws.secret_access_key", "from-store");
        secrets.Set("llm.api_key", "sk-test");
        var doc = ConfigParser.Parse("""
            [llm]
            api_key = ""
            [tenants.work.aws]
            alias = "W"
            region = "us-east-1"
            access_key_id = "AKIA"
            secret_access_key = ""
            """, secrets);
        Assert.Equal("from-store", doc.Tenants[0].Aws.SecretAccessKey);
        Assert.Equal("sk-test", doc.Llm.ApiKey);
    }
}

public class WindowsParserTests
{
    [Fact]
    public void Parses_netsh_interface_table()
    {
        const string stdout = """
            Admin State    State          Type             Interface Name
            -------------------------------------------------------------------------
            Enabled        Connected      Dedicated        Ethernet
            Enabled        Connected      Dedicated        Wi-Fi
            Disabled       Disconnected   Dedicated        以太网 2
            """;
        var names = NetshParser.ParseInterfaceNames(stdout);
        Assert.Equal(["Ethernet", "Wi-Fi", "以太网 2"], names);
    }

    [Fact]
    public void Parses_netstat_listening_rows_only()
    {
        const string stdout = """
            Active Connections

              Proto  Local Address          Foreign Address        State           PID
              TCP    0.0.0.0:7890          0.0.0.0:0              LISTENING       4321
              TCP    127.0.0.1:5173        0.0.0.0:0              LISTENING       100
              TCP    127.0.0.1:5173        127.0.0.1:9            ESTABLISHED     100
            """;
        var rows = NetstatParser.ParseListeners(stdout);
        Assert.Equal(2, rows.Count);
        Assert.Equal((ushort)7890, rows[0].Port);
        Assert.Equal(4321u, rows[0].Pid);
        Assert.Equal("0.0.0.0", rows[0].Address);
    }

    [Fact]
    public void Path_audit_marks_duplicates()
    {
        var entries = PathAudit.Analyze(["C:\\Tools", "C:\\Other", "C:\\Tools"], expand: s => s);
        Assert.Equal(3, entries.Count);
        Assert.False(entries[0].IsDuplicate);
        Assert.True(entries[2].IsDuplicate);
        Assert.Equal(0, entries[2].DuplicateOfIndex);
    }

    [Fact]
    public void Port_catalog_marks_rdp_as_high_risk()
    {
        var listener = new PortListener { Port = 3389, ProcessName = "svchost" };
        PortCatalog.Enrich(listener);
        Assert.Equal("high", listener.RiskLevel);
        Assert.Equal("RDP", listener.ServiceName);
    }
}

public class ServiceTests
{
    [Fact]
    public void Ports_dedupe_and_sort_by_port()
    {
        var listeners = new List<PortListener>
        {
            new() { Protocol = "TCP", LocalAddress = "0.0.0.0", Port = 8080, Pid = 2, ProcessName = "b" },
            new() { Protocol = "TCP", LocalAddress = "0.0.0.0", Port = 5173, Pid = 1, ProcessName = "a" },
            new() { Protocol = "TCP", LocalAddress = "0.0.0.0", Port = 5173, Pid = 1, ProcessName = "a" },
        };
        PortsService.DedupeAndSort(listeners);
        Assert.Equal(2, listeners.Count);
        Assert.Equal((ushort)5173, listeners[0].Port);
        Assert.Equal((ushort)8080, listeners[1].Port);
    }

    [Fact]
    public void Network_apply_dhcp_issues_netsh_and_requires_interface()
    {
        var commands = new List<string>();
        var runner = new ScriptedProcessRunner((_, args) =>
        {
            commands.Add(string.Join(' ', args));
            return new CommandResult(0, "", "");
        });
        var store = new StaticConfigStore(ConfigParser.Parse("""
            [network.profiles.dhcp]
            name = "办公"
            mode = "dhcp"
            dns = "auto"
            """));
        var service = new NetworkService(store, runner);
        var message = service.Apply("dhcp", "Ethernet");
        Assert.Contains("Ethernet", message);
        Assert.Contains(commands, c => c.Contains("source=dhcp"));
        var ex = Assert.Throws<InvalidOperationException>(() => service.Apply("dhcp", "  "));
        Assert.Contains("网卡", ex.Message);
    }

    [Fact]
    public void Proxy_apply_writes_registry_and_builds_override()
    {
        var commands = new List<string>();
        var runner = new ScriptedProcessRunner((file, args) =>
        {
            commands.Add(file + " " + string.Join(' ', args));
            return new CommandResult(0, "", "");
        });
        var store = new StaticConfigStore(ConfigParser.Parse("""
            [proxy.server_profiles.clash]
            name = "Clash 本地"
            server = "127.0.0.1:7890"
            [proxy.bypass_profiles.local]
            name = "本地网络"
            [[proxy.bypass_profiles.local.entries]]
            pattern = "localhost"
            """));
        var service = new ProxyService(store, runner);
        var message = service.Apply("clash", ["local"], true);
        Assert.Contains("Clash 本地", message);
        Assert.Contains(commands, c => c.Contains("ProxyServer") && c.Contains("127.0.0.1:7890"));
        Assert.Contains(commands, c => c.Contains("ProxyOverride") && c.Contains("localhost;<local>"));
    }

    [Fact]
    public void Env_apply_writes_profile_values_and_clears_empty()
    {
        var env = new DictionaryUserEnvironment();
        env.SetUser("NPM_CONFIG_REGISTRY", "https://registry.npmjs.org");
        var store = new StaticConfigStore(ConfigParser.Parse("""
            [env.npm]
            label = "NPM"
            vars = ["NPM_CONFIG_REGISTRY"]
            [env.npm.profiles.official]
            name = "官方"
            NPM_CONFIG_REGISTRY = ""
            [env.npm.profiles.npmmirror]
            name = "npmmirror"
            NPM_CONFIG_REGISTRY = "https://registry.npmmirror.com"
            """));
        var service = new EnvService(store, env);
        service.Apply("npm", "npmmirror");
        Assert.Equal("https://registry.npmmirror.com", env.ReadUser()["NPM_CONFIG_REGISTRY"]);
        service.Apply("npm", "official");
        Assert.False(env.ReadUser().ContainsKey("NPM_CONFIG_REGISTRY"));
        var states = service.GetStates();
        Assert.Equal("npm", Assert.Single(states).Manager);
    }

    [Fact]
    public async Task Ec2_service_lists_configured_machines()
    {
        var store = new StaticConfigStore(ConfigParser.Parse("""
            [tenants.work.aws]
            alias = "公司"
            region = "us-east-1"
            access_key_id = "AKIA"
            secret_access_key = "s"
            [tenants.work.machines.web]
            id = "i-abc"
            alias = "Web"
            """));
        var service = new Ec2Service(store, new ConfiguredOnlyEc2Client());
        var rows = await service.ListInstancesAsync("work");
        var row = Assert.Single(rows);
        Assert.Equal("i-abc", row.InstanceId);
        Assert.Equal("Web", row.Alias);
    }

    [Fact]
    public void Aws_v4_signature_key_is_stable()
    {
        var key = AwsV4.GetSignatureKey("wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", "20120215", "us-east-1", "iam");
        Assert.Equal(32, key.Length);
        Assert.Equal("f4780e2d9f65fa895f9c67b32ce1baf0b0d8a43505a000a1a9e090d414db404d", Convert.ToHexString(key).ToLowerInvariant());
    }

    [Fact]
    public void Tool_catalog_marks_core_tools()
    {
        Assert.Contains(ToolCatalog.All, t => t.Id == "ec2" && t.CoreImplemented);
        Assert.Contains(ToolCatalog.All, t => t.Id == "color-lab" && !t.CoreImplemented);
        Assert.Equal("net", ToolCatalog.FeatureIdFor("net-proxy"));
        Assert.Equal("toolchains", ToolCatalog.FeatureIdFor("toolchains-node"));
    }
}

internal sealed class StaticConfigStore : IConfigStore
{
    private ConfigDocument _document;

    public StaticConfigStore(ConfigDocument document) => _document = document;

    public ConfigDocument Load() => _document;
    public void SaveRaw(string toml) => _document = ConfigParser.Parse(toml);
    public void EnsureInitialized() { }
}

internal sealed class DictionaryUserEnvironment : IUserEnvironment
{
    private readonly Dictionary<string, string> _values = new(StringComparer.OrdinalIgnoreCase);

    public IReadOnlyDictionary<string, string> ReadUser() =>
        new Dictionary<string, string>(_values, StringComparer.OrdinalIgnoreCase);

    public void SetUser(string name, string? value)
    {
        if (string.IsNullOrEmpty(value))
        {
            _values.Remove(name);
        }
        else
        {
            _values[name] = value;
        }
    }
}
