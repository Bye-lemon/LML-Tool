using YingpingToolbox.Core.Config;
using YingpingToolbox.Core.Models;
using YingpingToolbox.Core.Windows;

namespace YingpingToolbox.Core.Services;

public interface IUserEnvironment
{
    IReadOnlyDictionary<string, string> ReadUser();
    void SetUser(string name, string? value);
}

public sealed class ProcessUserEnvironment : IUserEnvironment
{
    public IReadOnlyDictionary<string, string> ReadUser()
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (OperatingSystem.IsWindows())
        {
            foreach (System.Collections.DictionaryEntry entry in Environment.GetEnvironmentVariables(EnvironmentVariableTarget.User))
            {
                result[entry.Key?.ToString() ?? ""] = entry.Value?.ToString() ?? "";
            }
        }
        else
        {
            foreach (System.Collections.DictionaryEntry entry in Environment.GetEnvironmentVariables())
            {
                result[entry.Key?.ToString() ?? ""] = entry.Value?.ToString() ?? "";
            }
        }

        result.Remove("");
        return result;
    }

    public void SetUser(string name, string? value)
    {
        var target = OperatingSystem.IsWindows()
            ? EnvironmentVariableTarget.User
            : EnvironmentVariableTarget.Process;
        Environment.SetEnvironmentVariable(name, string.IsNullOrEmpty(value) ? null : value, target);
    }
}

public sealed class EnvService
{
    private readonly IConfigStore _store;
    private readonly IUserEnvironment _environment;

    public EnvService(IConfigStore store, IUserEnvironment environment)
    {
        _store = store;
        _environment = environment;
    }

    public EnvConfig Load() => _store.Load().Env;

    public IReadOnlyList<ManagerEnvState> GetStates()
    {
        var config = Load();
        var user = _environment.ReadUser();
        return config.Projects.Select(project => ToState(project, user)).ToList();
    }

    public string Apply(string managerId, string profileId)
    {
        var config = Load();
        var project = config.Projects.FirstOrDefault(p => p.Id == managerId)
            ?? throw new InvalidOperationException($"未找到环境变量项目: {managerId}");
        var profile = project.Profiles.FirstOrDefault(p => p.ProfileId == profileId)
            ?? throw new InvalidOperationException($"未找到 profile: {profileId}");

        foreach (var name in project.Vars)
        {
            profile.Values.TryGetValue(name, out var value);
            _environment.SetUser(name, string.IsNullOrWhiteSpace(value) ? null : value);
        }

        return $"已应用 {project.Label} / {profile.Name}";
    }

    private static ManagerEnvState ToState(EnvProject project, IReadOnlyDictionary<string, string> user)
    {
        var vars = project.Vars.Select(name =>
        {
            user.TryGetValue(name, out var value);
            return new EnvVarState
            {
                Name = name,
                Value = value ?? "",
                Persisted = !string.IsNullOrEmpty(value),
            };
        }).ToList();

        var primary = vars.FirstOrDefault();
        var matched = project.Profiles.FirstOrDefault(p => ProfileMatches(p, project.Vars, user));
        return new ManagerEnvState
        {
            Manager = project.Id,
            EnvVars = vars,
            EffectiveValue = primary?.Value ?? "",
            EffectiveSource = matched is null ? (primary?.Persisted == true ? "user" : "unset") : matched.Name,
            ActiveProfileId = project.Active,
            MatchedProfileId = matched?.ProfileId,
        };
    }

    private static bool ProfileMatches(EnvProfile profile, IEnumerable<string> vars, IReadOnlyDictionary<string, string> user)
    {
        foreach (var name in vars)
        {
            profile.Values.TryGetValue(name, out var expected);
            user.TryGetValue(name, out var actual);
            expected ??= "";
            actual ??= "";
            if (!string.Equals(expected, actual, StringComparison.Ordinal))
            {
                return false;
            }
        }

        return true;
    }
}

public sealed class PortsService
{
    private readonly IProcessRunner _runner;

    public PortsService(IProcessRunner runner)
    {
        _runner = runner;
    }

    public IReadOnlyList<PortListener> ListListeners()
    {
        CommandResult result = OperatingSystem.IsWindows()
            ? _runner.Run("netstat", ["-ano", "-p", "tcp"])
            : _runner.Run("ss", ["-lptn"]);

        var rows = OperatingSystem.IsWindows()
            ? NetstatParser.ParseListeners(result.Stdout)
            : ParseSs(result.Stdout);

        var listeners = rows.Select(row =>
        {
            var listener = new PortListener
            {
                Protocol = row.Protocol,
                LocalAddress = row.Address,
                Port = row.Port,
                Pid = row.Pid,
                ProcessName = ResolveProcessName(row.Pid),
                State = row.State,
            };
            PortCatalog.Enrich(listener);
            return listener;
        }).ToList();

        return DedupeAndSort(listeners);
    }

    public PortLookup Lookup(ushort port)
    {
        var listeners = ListListeners().Where(l => l.Port == port).ToList();
        return new PortLookup { Port = port, InUse = listeners.Count > 0, Listeners = listeners };
    }

    public KillProcessResult Kill(uint pid, bool force)
    {
        if (pid == 0)
        {
            return new KillProcessResult { Success = false, Pid = pid, Message = "无效 PID" };
        }

        var args = OperatingSystem.IsWindows()
            ? force ? new[] { "/PID", pid.ToString(), "/F" } : ["/PID", pid.ToString()]
            : force ? new[] { "-9", pid.ToString() } : ["-TERM", pid.ToString()];
        var file = OperatingSystem.IsWindows() ? "taskkill" : "kill";
        var result = _runner.Run(file, args);
        return new KillProcessResult
        {
            Success = result.Success,
            Pid = pid,
            Message = result.Success ? $"已结束进程 {pid}" : result.Stderr.Trim(),
        };
    }

    public static List<PortListener> DedupeAndSort(List<PortListener> listeners)
    {
        var seen = new HashSet<(string, string, ushort, uint)>();
        listeners.RetainWhere(l => seen.Add((l.Protocol, l.LocalAddress, l.Port, l.Pid)));
        listeners.Sort((a, b) =>
        {
            var cmp = a.Port.CompareTo(b.Port);
            if (cmp != 0) return cmp;
            cmp = string.Compare(a.Protocol, b.Protocol, StringComparison.Ordinal);
            if (cmp != 0) return cmp;
            cmp = string.Compare(a.LocalAddress, b.LocalAddress, StringComparison.Ordinal);
            return cmp != 0 ? cmp : a.Pid.CompareTo(b.Pid);
        });
        return listeners;
    }

    private string ResolveProcessName(uint pid)
    {
        if (pid == 0)
        {
            return "";
        }

        try
        {
            return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName;
        }
        catch
        {
            return "";
        }
    }

    private static IReadOnlyList<(string Protocol, string Address, ushort Port, string State, uint Pid)> ParseSs(string stdout)
    {
        var rows = new List<(string, string, ushort, string, uint)>();
        foreach (var raw in stdout.Split('\n'))
        {
            var cols = raw.Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            if (cols.Length < 4 || cols[0] is "Netid" or "State")
            {
                continue;
            }

            var proto = cols[0].Contains("tcp", StringComparison.OrdinalIgnoreCase) ? "TCP" : "UDP";
            var local = cols.Length >= 5 ? cols[4] : cols[3];
            if (!NetstatParser.TrySplitEndpoint(local, out var address, out var port))
            {
                continue;
            }

            uint pid = 0;
            var pidToken = cols.FirstOrDefault(c => c.Contains("pid=", StringComparison.OrdinalIgnoreCase));
            if (pidToken is not null)
            {
                var start = pidToken.IndexOf("pid=", StringComparison.OrdinalIgnoreCase) + 4;
                var span = pidToken[start..].TakeWhile(char.IsDigit).ToArray();
                _ = uint.TryParse(new string(span), out pid);
            }

            rows.Add((proto, address, port, "LISTENING", pid));
        }

        return rows;
    }
}

file static class ListExtensions
{
    public static void RetainWhere<T>(this List<T> list, Func<T, bool> predicate)
    {
        list.RemoveAll(item => !predicate(item));
    }
}
