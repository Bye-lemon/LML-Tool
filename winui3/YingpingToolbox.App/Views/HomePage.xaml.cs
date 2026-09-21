using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using YingpingToolbox.Core.Models;

namespace YingpingToolbox.Views;

public sealed partial class HomePage : Page
{
    public HomePage()
    {
        InitializeComponent();
        ToolGrid.ItemsSource = ToolCatalog.All.Select(HomeToolItem.From).ToList();
    }

    private void ToolGrid_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is HomeToolItem tool)
        {
            WindowHost.Navigate(tool.Id);
        }
    }
}

public sealed class HomeToolItem
{
    public required string Id { get; init; }
    public required string Label { get; init; }
    public required string Description { get; init; }
    public required string Glyph { get; init; }
    public Visibility CoreBadgeVisibility { get; init; }

    public static HomeToolItem From(ToolDef tool) => new()
    {
        Id = tool.Id,
        Label = tool.Label,
        Description = tool.Description,
        Glyph = tool.Glyph,
        CoreBadgeVisibility = tool.CoreImplemented ? Visibility.Visible : Visibility.Collapsed,
    };
}

internal static class WindowHost
{
    public static MainWindow? Main { get; set; }

    public static void Navigate(string tag) => Main?.Navigate(tag);
}
