using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using YingpingToolbox.Core.Models;

namespace YingpingToolbox.Views;

public sealed partial class EnvPage : Page
{
    public EnvPage()
    {
        InitializeComponent();
        Loaded += (_, _) => Reload();
    }

    private void Reload()
    {
        try
        {
            var config = App.Services.Env.Load();
            var states = App.Services.Env.GetStates().ToDictionary(s => s.Manager, s => s);
            ProjectList.ItemsSource = config.Projects.Select(p =>
            {
                states.TryGetValue(p.Id, out var state);
                return new EnvProjectVm
                {
                    Id = p.Id,
                    Header = string.IsNullOrWhiteSpace(p.Label) ? p.Id : p.Label,
                    StateText = state is null
                        ? "尚未读取系统环境"
                        : $"当前：{state.EffectiveSource} · {state.EffectiveValue}",
                    Profiles = p.Profiles,
                    SelectedProfile = p.Profiles.FirstOrDefault(x => x.ProfileId == (state?.MatchedProfileId ?? p.Active))
                        ?? p.Profiles.FirstOrDefault(),
                };
            }).ToList();
        }
        catch (Exception ex)
        {
            Show(ex.Message, InfoBarSeverity.Error);
        }
    }

    private void Apply_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            if ((sender as FrameworkElement)?.Tag is not EnvProjectVm vm || vm.SelectedProfile is null)
            {
                return;
            }

            Show(App.Services.Env.Apply(vm.Id, vm.SelectedProfile.ProfileId), InfoBarSeverity.Success);
            Reload();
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

public sealed class EnvProjectVm
{
    public required string Id { get; init; }
    public required string Header { get; init; }
    public required string StateText { get; init; }
    public required List<EnvProfile> Profiles { get; init; }
    public EnvProfile? SelectedProfile { get; set; }
}
