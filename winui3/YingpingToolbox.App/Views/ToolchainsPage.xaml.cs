using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace YingpingToolbox.Views;

public sealed partial class ToolchainsPage : Page
{
    public ToolchainsPage()
    {
        InitializeComponent();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        var tag = (e.Parameter as string ?? "toolchains-dev").Replace("toolchains-", "", StringComparison.Ordinal);
        ModeBar.SelectedItem = ModeBar.Items.OfType<SelectorBarItem>().FirstOrDefault(i => (i.Tag as string) == tag)
            ?? ModeBar.Items.OfType<SelectorBarItem>().FirstOrDefault();
        Reload();
    }

    private void ModeBar_SelectionChanged(SelectorBar sender, SelectorBarSelectionChangedEventArgs args) =>
        Reload();

    private void Reload()
    {
        try
        {
            var mode = ModeBar.SelectedItem?.Tag as string ?? "dev";
            Header.Title = mode switch
            {
                "install" => "工具安装",
                "node" => "Node 生态",
                "python" => "Python 生态",
                "bun" => "Bun 生态",
                "git" => "Git 工具链",
                _ => "开发环境",
            };
            Header.Subtitle = mode == "install"
                ? "本批先提供检测；安装动作仍可通过原 Tauri 版 CLI 完成。"
                : "扫描 PATH 中的可执行文件与版本。";

            ToolList.ItemsSource = mode switch
            {
                "node" => App.Services.Toolchains.DetectNode().Tools,
                "python" => App.Services.Toolchains.DetectPython().Tools,
                "bun" => App.Services.Toolchains.DetectBun().Tools,
                "git" => App.Services.Toolchains.DetectGit().Tools,
                _ => App.Services.Toolchains.DetectDevEnvironment().Tools,
            };
        }
        catch (Exception ex)
        {
            Banner.Message = ex.Message;
            Banner.Severity = InfoBarSeverity.Error;
            Banner.IsOpen = true;
        }
    }
}
