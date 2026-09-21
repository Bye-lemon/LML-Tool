using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using YingpingToolbox.Core.Models;

namespace YingpingToolbox.Views;

public sealed partial class ComingSoonPage : Page
{
    public ComingSoonPage()
    {
        InitializeComponent();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        var id = e.Parameter as string ?? "";
        var tool = ToolCatalog.Find(id);
        Header.Title = tool?.Label ?? "即将推出";
        Header.Subtitle = tool?.Description ?? "该功能尚未在 WinUI 3 原生版实现。";
    }
}
