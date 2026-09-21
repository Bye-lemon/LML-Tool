using Microsoft.UI.Xaml;
using YingpingToolbox.Core;
using YingpingToolbox.Core.Config;
using YingpingToolbox.Core.Secrets;
using YingpingToolbox.Core.Services;

namespace YingpingToolbox;

public partial class App : Application
{
    public static AppServices Services { get; private set; } = null!;

    private Window? _window;

    public App()
    {
        InitializeComponent();
        UnhandledException += (_, e) =>
        {
            e.Handled = true;
            System.Diagnostics.Debug.WriteLine(e.Message);
        };
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        var paths = new AppPaths();
        ISecretStore secrets = OperatingSystem.IsWindows()
            ? new WindowsCredentialStore()
            : new MemorySecretStore();
        var store = new FileConfigStore(paths, secrets);
        store.EnsureInitialized();
        var runner = new ProcessRunner();
        Services = new AppServices(
            paths,
            store,
            new SettingsService(store),
            new NetworkService(store, runner),
            new ProxyService(store, runner),
            new EnvService(store, new ProcessUserEnvironment()),
            new PortsService(runner),
            new ToolchainService(runner),
            new Ec2Service(store, new AwsQueryEc2Client()),
            new NavService(store));

        ApplyTheme(Services.Settings.LoadGeneral().ThemeMode);
        _window = new MainWindow();
        _window.Activate();
    }

    public static void ApplyTheme(string themeMode)
    {
        if (Current is null)
        {
            return;
        }

        Current.RequestedTheme = themeMode.ToLowerInvariant() switch
        {
            "dark" => ApplicationTheme.Dark,
            "light" => ApplicationTheme.Light,
            _ => Current.RequestedTheme,
        };
    }
}

public sealed record AppServices(
    AppPaths Paths,
    IConfigStore Config,
    SettingsService Settings,
    NetworkService Network,
    ProxyService Proxy,
    EnvService Env,
    PortsService Ports,
    ToolchainService Toolchains,
    Ec2Service Ec2,
    NavService Nav);
