using Tomlyn.Model;

namespace YingpingToolbox.Core.Config;

internal static class TomlAccess
{
    public static TomlTable? AsTable(object? value) => value as TomlTable;

    public static TomlTableArray? AsTableArray(object? value) => value as TomlTableArray;

    public static string? GetString(TomlTable table, string key)
    {
        if (!table.TryGetValue(key, out var value) || value is null)
        {
            return null;
        }

        return value switch
        {
            string s => s,
            TomlTable => null,
            IEnumerable<object> => null,
            _ => Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture),
        };
    }

    public static bool GetBool(TomlTable table, string key, bool fallback = false)
    {
        if (!table.TryGetValue(key, out var value) || value is null)
        {
            return fallback;
        }

        return value switch
        {
            bool b => b,
            string s when bool.TryParse(s, out var parsed) => parsed,
            _ => fallback,
        };
    }

    public static ushort GetUInt16(TomlTable table, string key, ushort fallback)
    {
        if (!table.TryGetValue(key, out var value) || value is null)
        {
            return fallback;
        }

        try
        {
            return Convert.ToUInt16(value, System.Globalization.CultureInfo.InvariantCulture);
        }
        catch
        {
            return fallback;
        }
    }

    public static uint GetUInt32(TomlTable table, string key, uint fallback)
    {
        if (!table.TryGetValue(key, out var value) || value is null)
        {
            return fallback;
        }

        try
        {
            return Convert.ToUInt32(value, System.Globalization.CultureInfo.InvariantCulture);
        }
        catch
        {
            return fallback;
        }
    }

    public static List<string> GetStringList(TomlTable table, string key)
    {
        if (!table.TryGetValue(key, out var value) || value is null)
        {
            return [];
        }

        if (value is string s)
        {
            return string.IsNullOrWhiteSpace(s) ? [] : [s];
        }

        if (value is IEnumerable<object> arr)
        {
            return arr.Select(item => Convert.ToString(item, System.Globalization.CultureInfo.InvariantCulture) ?? "")
                .Select(item => item.Trim())
                .Where(item => item.Length > 0)
                .ToList();
        }

        return [];
    }

    public static TomlTable? GetTable(TomlTable table, string key) =>
        table.TryGetValue(key, out var value) ? AsTable(value) : null;

    public static IEnumerable<KeyValuePair<string, TomlTable>> ChildTables(TomlTable table)
    {
        foreach (var (key, value) in table)
        {
            if (AsTable(value) is { } child)
            {
                yield return new KeyValuePair<string, TomlTable>(key, child);
            }
        }
    }
}
