namespace YingpingToolbox.Core;

public sealed class AppPaths
{
    public AppPaths(string? homeDirectory = null, string? localAppData = null)
    {
        HomeDirectory = homeDirectory ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (string.IsNullOrWhiteSpace(HomeDirectory))
        {
            HomeDirectory = Environment.CurrentDirectory;
        }

        ConfigDirectory = Path.Combine(HomeDirectory, AppInfo.CompatibleConfigDirName);
        ConfigFile = Path.Combine(ConfigDirectory, AppInfo.CompatibleConfigFileName);
        BackupsDirectory = Path.Combine(ConfigDirectory, "backups");

        var cacheRoot = localAppData
            ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (string.IsNullOrWhiteSpace(cacheRoot))
        {
            cacheRoot = Path.Combine(HomeDirectory, ".cache");
        }

        CacheDirectory = Path.Combine(cacheRoot, "lml-tool");
        WebstackCacheFile = Path.Combine(CacheDirectory, "webstack_mirror_cache.json");
        WebstackLogosDirectory = Path.Combine(CacheDirectory, "webstack-logos");
    }

    public string HomeDirectory { get; }
    public string ConfigDirectory { get; }
    public string ConfigFile { get; }
    public string BackupsDirectory { get; }
    public string CacheDirectory { get; }
    public string WebstackCacheFile { get; }
    public string WebstackLogosDirectory { get; }

    public void EnsureDirectories()
    {
        Directory.CreateDirectory(ConfigDirectory);
        Directory.CreateDirectory(BackupsDirectory);
        Directory.CreateDirectory(CacheDirectory);
        Directory.CreateDirectory(WebstackLogosDirectory);
    }
}
