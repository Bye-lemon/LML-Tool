using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace YingpingToolbox.Views;

public sealed partial class SettingsPage : Page
{
    public SettingsPage()
    {
        InitializeComponent();
        Loaded += (_, _) => Reload();
        ConfigPathCard.Description = App.Services.Paths.ConfigFile;
    }

    private void Reload_Click(object sender, RoutedEventArgs e) => Reload();

    private void Reload()
    {
        var general = App.Services.Settings.LoadGeneral();
        SelectTag(ThemeBox, general.ThemeMode);
        SelectTag(CloseBox, general.CloseBehavior);
        AutostartToggle.IsOn = general.AutostartEnabled;
        StartMinToggle.IsOn = general.StartMinimized;
        McpToggle.IsOn = general.McpEnabled;
        McpPortBox.Value = general.McpPort;
        RawBox.Text = App.Services.Settings.ReadRaw();
    }

    private void ThemeBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ThemeBox.SelectedItem is ComboBoxItem item && item.Tag is string tag)
        {
            App.ApplyTheme(tag);
        }
    }

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            App.Services.Settings.WriteRaw(RawBox.Text);
            Show("已写入 config.toml", InfoBarSeverity.Success);
            Reload();
        }
        catch (Exception ex)
        {
            Show(ex.Message, InfoBarSeverity.Error);
        }
    }

    private async void OpenDir_Click(object sender, RoutedEventArgs e)
    {
        var folder = await Windows.Storage.StorageFolder.GetFolderFromPathAsync(App.Services.Paths.ConfigDirectory);
        _ = await Windows.System.Launcher.LaunchFolderAsync(folder);
    }

    private static void SelectTag(ComboBox box, string tag)
    {
        foreach (var item in box.Items.OfType<ComboBoxItem>())
        {
            if (string.Equals(item.Tag as string, tag, StringComparison.OrdinalIgnoreCase))
            {
                box.SelectedItem = item;
                return;
            }
        }

        if (box.Items.Count > 0)
        {
            box.SelectedIndex = 0;
        }
    }

    private void Show(string message, InfoBarSeverity severity)
    {
        Banner.Message = message;
        Banner.Severity = severity;
        Banner.IsOpen = true;
    }
}
