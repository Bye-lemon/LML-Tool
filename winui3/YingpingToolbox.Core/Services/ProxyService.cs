using YingpingToolbox.Core.Config;
using YingpingToolbox.Core.Models;

namespace YingpingToolbox.Core.Services;

public sealed class ProxyService
{
    private readonly IConfigStore _store;
    private readonly IProcessRunner _runner;

    public ProxyService(IConfigStore store, IProcessRunner runner)
    {
        _store = store;
        _runner = runner;
    }

    public ProxyConfig Load() => _store.Load().Proxy;

    public CurrentProxyState GetCurrentState()
    {
        if (!OperatingSystem.IsWindows())
        {
            return new CurrentProxyState();
        }

        var enable = QueryReg("ProxyEnable");
        var server = QueryReg("ProxyServer");
        var bypass = QueryReg("ProxyOverride");
        var enabled = enable.Trim() is "0x1" or "1";
        return new CurrentProxyState
        {
            Enabled = enabled,
            Server = server,
            OverrideList = bypass,
        };
    }

    public string Apply(string serverProfileId, IReadOnlyList<string> bypassProfileIds, bool bypassLocal)
    {
        var config = Load();
        var server = config.ServerProfiles.FirstOrDefault(p => p.ProfileId == serverProfileId)
            ?? throw new InvalidOperationException($"未找到代理 profile「{serverProfileId}」");
        var entries = ConfigParser.MergeBypassEntries(config, bypassProfileIds);
        if (entries.Count == 0 && !bypassLocal)
        {
            throw new InvalidOperationException("请至少选择一个排除 profile，或启用「本地地址不走代理」");
        }

        var overrideList = ConfigParser.BuildProxyOverride(entries, bypassLocal);
        SetRegistry(true, server.Server, overrideList);

        var names = bypassProfileIds
            .Select(id => config.BypassProfiles.FirstOrDefault(p => p.ProfileId == id)?.Name)
            .Where(n => !string.IsNullOrEmpty(n))
            .ToList();
        var bypassLabel = names.Count == 0 ? "无" : string.Join("、", names);
        return $"已应用代理「{server.Name}」+ 排除 [{bypassLabel}]：{server.Server}";
    }

    public string Disable()
    {
        SetRegistry(false, null, null);
        return "已关闭系统代理";
    }

    private void SetRegistry(bool enable, string? server, string? overrideList)
    {
        RegAdd("ProxyEnable", "REG_DWORD", enable ? "1" : "0");
        if (!enable)
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(server))
        {
            throw new InvalidOperationException("启用代理时必须提供 server (host:port)");
        }

        RegAdd("ProxyServer", "REG_SZ", server);
        RegAdd("ProxyOverride", "REG_SZ", overrideList ?? "");
    }

    private void RegAdd(string valueName, string type, string data)
    {
        var result = _runner.Run("reg", [
            "add",
            @"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
            "/v", valueName, "/t", type, "/d", data, "/f",
        ]);
        if (!result.Success)
        {
            throw new InvalidOperationException($"设置 {valueName} 失败: {result.Stderr.Trim()}");
        }
    }

    private string QueryReg(string valueName)
    {
        var result = _runner.Run("reg", [
            "query",
            @"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
            "/v",
            valueName,
        ]);
        if (!result.Success)
        {
            return "";
        }

        foreach (var line in result.Stdout.Split('\n'))
        {
            if (!line.Contains(valueName, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var parts = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            return parts.Length == 0 ? "" : parts[^1].Trim();
        }

        return "";
    }
}
