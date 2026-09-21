namespace YingpingToolbox.Core.Services;

public sealed record CommandResult(int ExitCode, string Stdout, string Stderr)
{
    public bool Success => ExitCode == 0;
}

public interface IProcessRunner
{
    CommandResult Run(string fileName, IReadOnlyList<string> arguments, TimeSpan? timeout = null);
}

public sealed class ProcessRunner : IProcessRunner
{
    public CommandResult Run(string fileName, IReadOnlyList<string> arguments, TimeSpan? timeout = null)
    {
        using var process = new System.Diagnostics.Process();
        process.StartInfo.FileName = fileName;
        foreach (var argument in arguments)
        {
            process.StartInfo.ArgumentList.Add(argument);
        }

        process.StartInfo.RedirectStandardOutput = true;
        process.StartInfo.RedirectStandardError = true;
        process.StartInfo.UseShellExecute = false;
        process.StartInfo.CreateNoWindow = true;
        process.Start();
        var stdoutTask = process.StandardOutput.ReadToEndAsync();
        var stderrTask = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit((int)(timeout ?? TimeSpan.FromSeconds(10)).TotalMilliseconds))
        {
            try
            {
                process.Kill(entireProcessTree: true);
            }
            catch
            {
                // ignore
            }

            return new CommandResult(-1, stdoutTask.GetAwaiter().GetResult(), $"超时: {fileName}");
        }

        return new CommandResult(process.ExitCode, stdoutTask.GetAwaiter().GetResult(), stderrTask.GetAwaiter().GetResult());
    }
}

public sealed class ScriptedProcessRunner : IProcessRunner
{
    private readonly Func<string, IReadOnlyList<string>, CommandResult> _handler;

    public ScriptedProcessRunner(Func<string, IReadOnlyList<string>, CommandResult> handler)
    {
        _handler = handler;
    }

    public CommandResult Run(string fileName, IReadOnlyList<string> arguments, TimeSpan? timeout = null) =>
        _handler(fileName, arguments);
}
