using YingpingToolbox.Core.Config;
using YingpingToolbox.Core.Models;

namespace YingpingToolbox.Core.Services;

public sealed class NavService
{
    private readonly IConfigStore _store;

    public NavService(IConfigStore store)
    {
        _store = store;
    }

    public IReadOnlyList<NavGroup> Load() => _store.Load().NavGroups;
}

public sealed class SettingsService
{
    private readonly IConfigStore _store;

    public SettingsService(IConfigStore store)
    {
        _store = store;
    }

    public GeneralSettings LoadGeneral() => _store.Load().General;

    public string ReadRaw() => _store.Load().RawText;

    public void WriteRaw(string toml) => _store.SaveRaw(toml);

    public void EnsureInitialized() => _store.EnsureInitialized();
}
