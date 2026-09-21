using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using YingpingToolbox.Core.Models;

namespace YingpingToolbox.Views;

public sealed partial class PortsPage : Page
{
    private List<PortListener> _all = [];

    public PortsPage()
    {
        InitializeComponent();
        Loaded += (_, _) => Refresh();
    }

    private void Refresh_Click(object sender, RoutedEventArgs e) => Refresh();

    private void Refresh()
    {
        try
        {
            _all = App.Services.Ports.ListListeners().ToList();
            ApplyFilter();
        }
        catch (Exception ex)
        {
            Show(ex.Message, InfoBarSeverity.Error);
        }
    }

    private void FilterBox_TextChanged(object sender, TextChangedEventArgs e) => ApplyFilter();

    private void ApplyFilter()
    {
        var q = FilterBox.Text.Trim();
        ListenerList.ItemsSource = string.IsNullOrEmpty(q)
            ? _all
            : _all.Where(l =>
                l.Port.ToString().Contains(q, StringComparison.OrdinalIgnoreCase)
                || l.ProcessName.Contains(q, StringComparison.OrdinalIgnoreCase)
                || (l.ServiceName?.Contains(q, StringComparison.OrdinalIgnoreCase) ?? false)).ToList();
    }

    private async void Kill_Click(object sender, RoutedEventArgs e)
    {
        if (ListenerList.SelectedItem is not PortListener listener)
        {
            Show("请选择一条监听记录。", InfoBarSeverity.Warning);
            return;
        }

        var dialog = new ContentDialog
        {
            Title = "结束进程",
            Content = $"结束 PID {listener.Pid}（{listener.ProcessName}）？",
            PrimaryButtonText = "结束",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Close,
            XamlRoot = XamlRoot,
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary)
        {
            return;
        }

        var result = App.Services.Ports.Kill(listener.Pid, force: true);
        Show(result.Message, result.Success ? InfoBarSeverity.Success : InfoBarSeverity.Error);
        Refresh();
    }

    private void Show(string message, InfoBarSeverity severity)
    {
        Banner.Message = message;
        Banner.Severity = severity;
        Banner.IsOpen = true;
    }
}
