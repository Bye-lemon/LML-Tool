using Microsoft.UI.Xaml.Controls;

namespace YingpingToolbox.Controls;

public sealed partial class PageHeader : UserControl
{
    public PageHeader()
    {
        InitializeComponent();
    }

    public string Title
    {
        get => TitleBlock.Text;
        set => TitleBlock.Text = value;
    }

    public string Subtitle
    {
        get => SubtitleBlock.Text;
        set => SubtitleBlock.Text = value;
    }
}
