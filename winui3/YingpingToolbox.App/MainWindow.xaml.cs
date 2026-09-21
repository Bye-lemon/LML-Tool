using Microsoft.UI.Composition.SystemBackdrops;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using YingpingToolbox.Core.Models;
using YingpingToolbox.Views;

namespace YingpingToolbox;

public sealed partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();
        Title = "英平工具箱";
        ExtendsContentIntoTitleBar = true;
        SetTitleBar(AppTitleBar);
        ApplySystemBackdrop();
        WindowHost.Main = this;
        BuildNavigation();
        NavView.SelectedItem = NavView.MenuItems.OfType<NavigationViewItem>().FirstOrDefault(i => (i.Tag as string) == "home");
        Navigate("home");
    }

    private void ApplySystemBackdrop()
    {
        if (MicaController.IsSupported())
        {
            SystemBackdrop = new MicaBackdrop { Kind = MicaKind.Base };
            return;
        }

        if (DesktopAcrylicController.IsSupported())
        {
            SystemBackdrop = new DesktopAcrylicBackdrop();
        }
    }

    private void BuildNavigation()
    {
        NavView.MenuItems.Clear();
        NavView.MenuItems.Add(CreateItem("home", "主页", "\uE80F"));

        string? currentGroup = null;
        foreach (var tool in ToolCatalog.All)
        {
            if (currentGroup != tool.GroupKey)
            {
                currentGroup = tool.GroupKey;
                NavView.MenuItems.Add(new NavigationViewItemHeader { Content = tool.GroupTitle });
            }

            NavView.MenuItems.Add(CreateItem(tool.Id, tool.Label, tool.Glyph));
        }
    }

    private static NavigationViewItem CreateItem(string tag, string content, string glyph) =>
        new()
        {
            Content = content,
            Tag = tag,
            Icon = new FontIcon { Glyph = glyph },
        };

    private void NavView_SelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        if (args.IsSettingsSelected)
        {
            Navigate("settings");
            return;
        }

        if (args.SelectedItem is NavigationViewItem item && item.Tag is string tag)
        {
            Navigate(tag);
        }
    }

    private void NavView_ItemInvoked(NavigationView sender, NavigationViewItemInvokedEventArgs args)
    {
        if (args.IsSettingsInvoked)
        {
            Navigate("settings");
        }
    }

    public void Navigate(string tag)
    {
        var pageType = tag switch
        {
            "home" => typeof(HomePage),
            "settings" => typeof(SettingsPage),
            "ec2" => typeof(Ec2Page),
            "net-proxy" => typeof(NetworkPage),
            "net-interface" => typeof(NetworkPage),
            "env" => typeof(EnvPage),
            "ports" => typeof(PortsPage),
            "nav" => typeof(NavPage),
            "toolchains-dev" or "toolchains-install" or "toolchains-node"
                or "toolchains-python" or "toolchains-bun" or "toolchains-git" => typeof(ToolchainsPage),
            _ => typeof(ComingSoonPage),
        };

        ContentFrame.Navigate(pageType, tag);
        foreach (var item in NavView.MenuItems.OfType<NavigationViewItem>())
        {
            if ((item.Tag as string) == tag)
            {
                NavView.SelectedItem = item;
                break;
            }
        }
    }

    private void SearchBox_TextChanged(AutoSuggestBox sender, AutoSuggestBoxTextChangedEventArgs args)
    {
        if (args.Reason != AutoSuggestionBoxTextChangeReason.UserInput)
        {
            return;
        }

        var q = sender.Text.Trim();
        sender.ItemsSource = string.IsNullOrEmpty(q)
            ? Array.Empty<ToolDef>()
            : ToolCatalog.All.Where(t =>
                    t.Label.Contains(q, StringComparison.OrdinalIgnoreCase)
                    || t.Description.Contains(q, StringComparison.OrdinalIgnoreCase)
                    || t.Tags.Any(tag => tag.Contains(q, StringComparison.OrdinalIgnoreCase)))
                .Take(8)
                .ToList();
    }

    private void SearchBox_QuerySubmitted(AutoSuggestBox sender, AutoSuggestBoxQuerySubmittedEventArgs args)
    {
        if (args.ChosenSuggestion is ToolDef tool)
        {
            Navigate(tool.Id);
        }
        else if (!string.IsNullOrWhiteSpace(sender.Text))
        {
            var match = ToolCatalog.All.FirstOrDefault(t =>
                t.Label.Contains(sender.Text.Trim(), StringComparison.OrdinalIgnoreCase));
            if (match is not null)
            {
                Navigate(match.Id);
            }
        }
    }

    private void SearchBox_SuggestionChosen(AutoSuggestBox sender, AutoSuggestBoxSuggestionChosenEventArgs args)
    {
        if (args.SelectedItem is ToolDef tool)
        {
            sender.Text = tool.Label;
        }
    }
}
