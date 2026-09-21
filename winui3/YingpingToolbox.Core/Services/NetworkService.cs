using YingpingToolbox.Core.Config;
using YingpingToolbox.Core.Models;
using YingpingToolbox.Core.Windows;

namespace YingpingToolbox.Core.Services;

public sealed class NetworkService
{
    private readonly IConfigStore _store;
    private readonly IProcessRunner _runner;

    public NetworkService(IConfigStore store, IProcessRunner runner)
    {
        _store = store;
        _runner = runner;
    }

    public NetworkConfig Load() => _store.Load().Network;

    public IReadOnlyList<string> ListInterfaces()
    {
        if (OperatingSystem.IsWindows())
        {
            var result = _runner.Run("netsh", ["interface", "show", "interface"]);
            return NetshParser.ParseInterfaceNames(result.Stdout);
        }

        var linux = _runner.Run("sh", ["-c", "ls /sys/class/net 2>/dev/null || ip -o link show"]);
        return linux.Stdout.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => line.Contains(':') ? line.Split(':')[1].Trim() : line)
            .Where(name => name.Length > 0 && name != "lo")
            .Distinct(StringComparer.Ordinal)
            .OrderBy(name => name, StringComparer.Ordinal)
            .ToList();
    }

    public string Apply(string profileId, string? interfaceOverride)
    {
        var config = Load();
        var profile = config.Profiles.FirstOrDefault(p => p.ProfileId == profileId)
            ?? throw new InvalidOperationException($"未找到 profile: {profileId}");
        var iface = FirstNonEmpty(interfaceOverride, config.DefaultInterface)
            ?? throw new InvalidOperationException("请选择要应用的网卡。");

        return profile.IsDhcp ? ApplyDhcp(iface, profile) : ApplyStatic(iface, profile);
    }

    private string ApplyDhcp(string iface, NetworkProfile profile)
    {
        RunNetsh(["interface", "ip", "set", "address", $"name={iface}", "source=dhcp"]);
        if (profile.DnsAuto)
        {
            RunNetsh(["interface", "ip", "set", "dnsservers", $"name={iface}", "source=dhcp"]);
        }
        else
        {
            ApplyDns(iface, profile.DnsServers);
        }

        return $"已在「{iface}」应用 DHCP 剖面「{profile.Name}」";
    }

    private string ApplyStatic(string iface, NetworkProfile profile)
    {
        RunNetsh([
            "interface", "ip", "set", "address",
            $"name={iface}", "source=static",
            $"addr={profile.Ip}", $"mask={profile.Mask}", $"gateway={profile.Gateway}",
        ]);
        if (profile.DnsAuto)
        {
            RunNetsh(["interface", "ip", "set", "dnsservers", $"name={iface}", "source=dhcp"]);
        }
        else
        {
            ApplyDns(iface, profile.DnsServers);
        }

        return $"已在「{iface}」应用静态剖面「{profile.Name}」：{profile.Ip}";
    }

    private void ApplyDns(string iface, IReadOnlyList<string> servers)
    {
        if (servers.Count == 0)
        {
            return;
        }

        RunNetsh(["interface", "ip", "set", "dnsservers", $"name={iface}", "source=static", $"address={servers[0]}", "register=primary"]);
        for (var i = 1; i < servers.Count; i++)
        {
            RunNetsh(["interface", "ip", "add", "dnsservers", $"name={iface}", servers[i], $"index={i + 1}"]);
        }
    }

    private void RunNetsh(IReadOnlyList<string> args)
    {
        var result = _runner.Run("netsh", args);
        if (!result.Success)
        {
            var detail = string.Join(" | ", new[] { result.Stderr.Trim(), result.Stdout.Trim() }.Where(s => s.Length > 0));
            throw new InvalidOperationException(string.IsNullOrEmpty(detail)
                ? "netsh 失败，请以管理员身份运行或检查网卡名称。"
                : detail);
        }
    }

    private static string? FirstNonEmpty(params string?[] values) =>
        values.Select(v => v?.Trim()).FirstOrDefault(v => !string.IsNullOrEmpty(v));
}
