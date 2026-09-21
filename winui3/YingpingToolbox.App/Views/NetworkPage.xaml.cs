using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using YingpingToolbox.Core.Models;

namespace YingpingToolbox.Views;

public sealed partial class NetworkPage : Page
{
    public NetworkPage()
    {
        InitializeComponent();
        Loaded += (_, _) => Reload();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        var tag = e.Parameter as string ?? "net-proxy";
        ModeBar.SelectedItem = ModeBar.Items.OfType<SelectorBarItem>().FirstOrDefault(i =>
            (i.Tag as string) == (tag == "net-interface" ? "interface" : "proxy"));
        ApplyMode();
    }

    private void ModeBar_SelectionChanged(SelectorBar sender, SelectorBarSelectionChangedEventArgs args) =>
        ApplyMode();

    private void ApplyMode()
    {
        var isProxy = (ModeBar.SelectedItem?.Tag as string) != "interface";
        ProxyPanel.Visibility = isProxy ? Visibility.Visible : Visibility.Collapsed;
        InterfacePanel.Visibility = isProxy ? Visibility.Collapsed : Visibility.Visible;
        Header.Title = isProxy ? "本地代理" : "网卡配置";
        Header.Subtitle = isProxy
            ? "读写 HKCU\\...\\Internet Settings，与系统「代理服务器」一致"
            : "使用 netsh 应用 DHCP / 静态 IP 剖面（可能需要管理员权限）";
    }

    private void Reload()
    {
        try
        {
            var proxy = App.Services.Proxy.Load();
            ServerProfileBox.ItemsSource = proxy.ServerProfiles;
            ServerProfileBox.DisplayMemberPath = "Name";
            ServerProfileBox.SelectedItem = proxy.ServerProfiles.FirstOrDefault(p => p.ProfileId == proxy.DefaultServerProfile)
                ?? proxy.ServerProfiles.FirstOrDefault();
            BypassList.ItemsSource = proxy.BypassProfiles;
            BypassList.DisplayMemberPath = "Name";
            BypassLocalToggle.IsOn = proxy.BypassLocal;
            var state = App.Services.Proxy.GetCurrentState();
            ProxyStateText.Text = state.Enabled
                ? $"已启用 · {state.Server} · 排除 {state.OverrideList}"
                : "系统代理未启用";

            InterfaceBox.ItemsSource = App.Services.Network.ListInterfaces();
            var network = App.Services.Network.Load();
            if (!string.IsNullOrWhiteSpace(network.DefaultInterface))
            {
                InterfaceBox.SelectedItem = network.DefaultInterface;
            }
            else if (InterfaceBox.Items.Count > 0)
            {
                InterfaceBox.SelectedIndex = 0;
            }

            ProfileList.ItemsSource = network.Profiles;
        }
        catch (Exception ex)
        {
            Show(ex.Message, InfoBarSeverity.Error);
        }
    }

    private void ApplyProxy_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            if (ServerProfileBox.SelectedItem is not ProxyServerProfile server)
            {
                Show("请选择代理 Profile。", InfoBarSeverity.Warning);
                return;
            }

            var bypassIds = BypassList.SelectedItems.OfType<ProxyBypassProfile>().Select(p => p.ProfileId).ToList();
            var message = App.Services.Proxy.Apply(server.ProfileId, bypassIds, BypassLocalToggle.IsOn);
            Show(message, InfoBarSeverity.Success);
            Reload();
        }
        catch (Exception ex)
        {
            Show(ex.Message, InfoBarSeverity.Error);
        }
    }

    private void DisableProxy_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            Show(App.Services.Proxy.Disable(), InfoBarSeverity.Success);
            Reload();
        }
        catch (Exception ex)
        {
            Show(ex.Message, InfoBarSeverity.Error);
        }
    }

    private void ApplyNetwork_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            var profileId = (sender as FrameworkElement)?.Tag as string;
            var iface = InterfaceBox.SelectedItem as string;
            if (string.IsNullOrEmpty(profileId))
            {
                return;
            }

            Show(App.Services.Network.Apply(profileId, iface), InfoBarSeverity.Success);
        }
        catch (Exception ex)
        {
            Show(ex.Message, InfoBarSeverity.Error);
        }
    }

    private void Show(string message, InfoBarSeverity severity)
    {
        Banner.Message = message;
        Banner.Severity = severity;
        Banner.IsOpen = true;
    }
}
