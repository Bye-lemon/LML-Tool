namespace YingpingToolbox.Core.Windows;

public static class NetshParser
{
    public static IReadOnlyList<string> ParseInterfaceNames(string stdout)
    {
        var names = new List<string>();
        foreach (var raw in stdout.Split('\n'))
        {
            var line = raw.Trim();
            if (line.Length == 0 || line.StartsWith('-') || line.StartsWith("Admin State", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var cols = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            if (cols.Length >= 4)
            {
                var name = string.Join(' ', cols.Skip(3));
                if (name.Length > 0)
                {
                    names.Add(name);
                }
            }
        }

        return names;
    }
}

public static class NetstatParser
{
    public static IReadOnlyList<(string Protocol, string Address, ushort Port, string State, uint Pid)> ParseListeners(string stdout)
    {
        var rows = new List<(string, string, ushort, string, uint)>();
        foreach (var raw in stdout.Split('\n'))
        {
            var line = raw.Trim();
            if (line.Length == 0 || line.StartsWith("Proto", StringComparison.OrdinalIgnoreCase) || line.StartsWith("Active", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var cols = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            if (cols.Length < 4)
            {
                continue;
            }

            var proto = cols[0].ToUpperInvariant();
            if (proto is not "TCP" and not "TCPV6" and not "UDP" and not "UDPV6")
            {
                continue;
            }

            var local = cols[1];
            var state = proto.StartsWith("TCP", StringComparison.Ordinal) && cols.Length >= 4 ? cols[3] : "LISTENING";
            if (proto.StartsWith("TCP", StringComparison.Ordinal) &&
                !state.Equals("LISTENING", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (!TrySplitEndpoint(local, out var address, out var port))
            {
                continue;
            }

            var pidToken = cols[^1];
            if (!uint.TryParse(pidToken, out var pid))
            {
                pid = 0;
            }

            rows.Add((proto.Replace("V6", "", StringComparison.OrdinalIgnoreCase), address, port, state, pid));
        }

        return rows;
    }

    public static bool TrySplitEndpoint(string endpoint, out string address, out ushort port)
    {
        address = "";
        port = 0;
        var lastColon = endpoint.LastIndexOf(':');
        if (lastColon <= 0 || lastColon == endpoint.Length - 1)
        {
            return false;
        }

        var host = endpoint[..lastColon].Trim('[', ']');
        if (!ushort.TryParse(endpoint[(lastColon + 1)..], out port))
        {
            return false;
        }

        address = host;
        return true;
    }
}

public static class PathAudit
{
    public static IReadOnlyList<Models.PathEntryAudit> Analyze(IEnumerable<string> entries, Func<string, string>? expand = null)
    {
        var result = new List<Models.PathEntryAudit>();
        var seen = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var index = 0;
        foreach (var raw in entries)
        {
            var trimmed = raw.Trim();
            if (trimmed.Length == 0)
            {
                continue;
            }

            var expanded = expand?.Invoke(trimmed) ?? Environment.ExpandEnvironmentVariables(trimmed);
            var exists = Directory.Exists(expanded) || File.Exists(expanded);
            int? duplicateOf = null;
            var key = expanded.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            if (seen.TryGetValue(key, out var first))
            {
                duplicateOf = first;
            }
            else
            {
                seen[key] = index;
            }

            result.Add(new Models.PathEntryAudit
            {
                Index = index,
                Raw = trimmed,
                Expanded = expanded,
                Exists = exists,
                IsDuplicate = duplicateOf is not null,
                DuplicateOfIndex = duplicateOf,
            });
            index++;
        }

        return result;
    }

    public static IReadOnlyList<string> SplitPath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return [];
        }

        return path.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    }
}

public static class PortCatalog
{
    private static readonly Dictionary<ushort, (string Category, string Service, string Risk)> Known = new()
    {
        [22] = ("remote", "SSH", "medium"),
        [80] = ("web", "HTTP", "low"),
        [443] = ("web", "HTTPS", "low"),
        [3389] = ("remote", "RDP", "high"),
        [445] = ("file", "SMB", "high"),
        [3306] = ("database", "MySQL", "medium"),
        [5432] = ("database", "PostgreSQL", "medium"),
        [6379] = ("database", "Redis", "medium"),
        [27017] = ("database", "MongoDB", "medium"),
        [5173] = ("dev", "Vite", "low"),
        [3000] = ("dev", "Node", "low"),
        [8080] = ("web", "HTTP-Alt", "low"),
        [7890] = ("proxy", "Clash", "low"),
        [10809] = ("proxy", "V2Ray", "low"),
    };

    public static void Enrich(Models.PortListener listener)
    {
        if (Known.TryGetValue(listener.Port, out var info))
        {
            listener.Category = info.Category;
            listener.ServiceName = info.Service;
            listener.RiskLevel = info.Risk;
            listener.RiskReason = info.Risk is "high" or "medium"
                ? $"{info.Service} 端口 {listener.Port} 正在监听"
                : null;
            return;
        }

        listener.Category = "other";
        listener.RiskLevel = "low";
    }
}
