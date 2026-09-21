using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using YingpingToolbox.Core.Models;

namespace YingpingToolbox.Views;

public sealed partial class Ec2Page : Page
{
    public Ec2Page()
    {
        InitializeComponent();
        Loaded += async (_, _) => await LoadTenantsAsync();
    }

    private async Task LoadTenantsAsync()
    {
        try
        {
            var tenants = App.Services.Ec2.ListTenants();
            TenantBox.ItemsSource = tenants.Select(t => t.TenantId).ToList();
            if (tenants.Count > 0)
            {
                TenantBox.SelectedIndex = 0;
            }
            else
            {
                Show("尚未配置 EC2 租户。请在设置中编辑 config.toml 的 [tenants.*] 段。", InfoBarSeverity.Warning);
            }
        }
        catch (Exception ex)
        {
            Show(ex.Message, InfoBarSeverity.Error);
        }

        await Task.CompletedTask;
    }

    private async void TenantBox_SelectionChanged(object sender, SelectionChangedEventArgs e) =>
        await RefreshAsync();

    private async void Refresh_Click(object sender, RoutedEventArgs e) => await RefreshAsync();

    private async Task RefreshAsync()
    {
        if (TenantBox.SelectedItem is not string tenantId)
        {
            return;
        }

        try
        {
            InstanceList.ItemsSource = await App.Services.Ec2.ListInstancesAsync(tenantId);
        }
        catch (Exception ex)
        {
            Show(ex.Message, InfoBarSeverity.Error);
        }
    }

    private async void Start_Click(object sender, RoutedEventArgs e) =>
        await RunActionAsync((tenant, id) => App.Services.Ec2.StartAsync(tenant, id));

    private async void Stop_Click(object sender, RoutedEventArgs e) =>
        await RunActionAsync((tenant, id) => App.Services.Ec2.StopAsync(tenant, id, force: false));

    private async void Reboot_Click(object sender, RoutedEventArgs e) =>
        await RunActionAsync((tenant, id) => App.Services.Ec2.RebootAsync(tenant, id));

    private async Task RunActionAsync(Func<string, string, Task> action)
    {
        if (TenantBox.SelectedItem is not string tenantId || InstanceList.SelectedItem is not Ec2InstanceRow row)
        {
            Show("请先选择租户和实例。", InfoBarSeverity.Warning);
            return;
        }

        try
        {
            await action(tenantId, row.InstanceId);
            Show($"已提交 {row.InstanceId}", InfoBarSeverity.Success);
            await RefreshAsync();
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
