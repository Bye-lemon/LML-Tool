using YingpingToolbox.Core.Models;
using YingpingToolbox.Core.Windows;

namespace YingpingToolbox.Core.Services;

public sealed class ToolchainService
{
    private readonly IProcessRunner _runner;
    private static readonly string[] DefaultTools =
        ["node", "npm", "npx", "pnpm", "yarn", "python", "python3", "pip", "pip3", "uv", "bun", "git", "rustc", "cargo", "go"];

    public ToolchainService(IProcessRunner runner)
    {
        _runner = runner;
    }

    public DevEnvironment DetectDevEnvironment()
    {
        var processPath = Environment.GetEnvironmentVariable("PATH") ?? "";
        var processEntries = PathAudit.SplitPath(processPath);
        string? userPath = null;
        if (OperatingSystem.IsWindows())
        {
            userPath = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.User);
        }

        var env = new DevEnvironment
        {
            ProcessPathEntries = processEntries.ToList(),
            UserPath = userPath,
            ProcessPath = new PathLayer
            {
                Source = "process",
                Entries = PathAudit.Analyze(processEntries).ToList(),
            },
            UserPathLayer = userPath is null
                ? null
                : new PathLayer { Source = "user", Entries = PathAudit.Analyze(PathAudit.SplitPath(userPath)).ToList() },
        };

        foreach (var name in DefaultTools)
        {
            env.Tools.Add(DetectTool(name, EcosystemFor(name)));
        }

        return env;
    }

    public EcosystemSnapshot DetectNode(string? projectDir = null) =>
        DetectEcosystem("node", ["node", "npm", "npx", "pnpm", "yarn", "nvm"], projectDir);

    public EcosystemSnapshot DetectPython(string? projectDir = null) =>
        DetectEcosystem("python", ["python", "python3", "pip", "pip3", "uv", "poetry"], projectDir);

    public EcosystemSnapshot DetectBun(string? projectDir = null) =>
        DetectEcosystem("bun", ["bun", "bunx"], projectDir);

    public EcosystemSnapshot DetectGit() =>
        DetectEcosystem("git", ["git", "gh"], null);

    private EcosystemSnapshot DetectEcosystem(string name, IReadOnlyList<string> tools, string? projectDir)
    {
        var snapshot = new EcosystemSnapshot { Name = name, ProjectDir = projectDir };
        foreach (var tool in tools)
        {
            snapshot.Tools.Add(DetectTool(tool, name));
        }

        if (!string.IsNullOrWhiteSpace(projectDir) && Directory.Exists(projectDir))
        {
            var markers = name switch
            {
                "node" => new[] { "package.json", "pnpm-lock.yaml", "yarn.lock" },
                "python" => new[] { "pyproject.toml", "requirements.txt" },
                "bun" => new[] { "bun.lockb", "package.json" },
                _ => [],
            };
            foreach (var marker in markers)
            {
                if (File.Exists(Path.Combine(projectDir, marker)))
                {
                    snapshot.Notes.Add($"发现 {marker}");
                }
            }
        }

        return snapshot;
    }

    private DiscoveredTool DetectTool(string name, string ecosystem)
    {
        var locator = OperatingSystem.IsWindows() ? "where" : "which";
        var located = _runner.Run(locator, [name]);
        var path = located.Success
            ? located.Stdout.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault()
            : null;
        string? version = null;
        if (!string.IsNullOrEmpty(path))
        {
            var ver = _runner.Run(name, ["--version"]);
            if (ver.Success)
            {
                version = (ver.Stdout.Trim() + " " + ver.Stderr.Trim()).Trim().Split('\n')[0].Trim();
            }
        }

        return new DiscoveredTool
        {
            Name = name,
            Ecosystem = ecosystem,
            Visibility = string.IsNullOrEmpty(path) ? "missing" : "on-path",
            Path = path,
            Version = version,
            Hint = string.IsNullOrEmpty(path) ? $"未在 PATH 中找到 {name}" : null,
        };
    }

    private static string EcosystemFor(string name) => name switch
    {
        "node" or "npm" or "npx" or "pnpm" or "yarn" => "node",
        "python" or "python3" or "pip" or "pip3" or "uv" => "python",
        "bun" => "bun",
        "git" => "git",
        "rustc" or "cargo" => "rust",
        "go" => "go",
        _ => "other",
    };
}
