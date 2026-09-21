using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace YingpingToolbox.Views;

public sealed partial class NavPage : Page
{
    public NavPage()
    {
        InitializeComponent();
        Loaded += (_, _) => GroupList.ItemsSource = App.Services.Nav.Load();
    }

    private void Link_Click(object sender, RoutedEventArgs e)
    {
        if ((sender as FrameworkElement)?.Tag is string url && Uri.TryCreate(url, UriKind.Absolute, out var uri))
        {
            _ = Windows.System.Launcher.LaunchUriAsync(uri);
        }
    }
}
