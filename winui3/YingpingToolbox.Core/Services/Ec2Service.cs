using System.Globalization;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using YingpingToolbox.Core.Config;
using YingpingToolbox.Core.Models;

namespace YingpingToolbox.Core.Services;

public interface IEc2Client
{
    Task<IReadOnlyList<Ec2InstanceRow>> ListAsync(Ec2Tenant tenant, CancellationToken cancellationToken = default);
    Task StartAsync(Ec2Tenant tenant, string instanceId, CancellationToken cancellationToken = default);
    Task StopAsync(Ec2Tenant tenant, string instanceId, bool force, CancellationToken cancellationToken = default);
    Task RebootAsync(Ec2Tenant tenant, string instanceId, CancellationToken cancellationToken = default);
}

public sealed class Ec2Service
{
    private readonly IConfigStore _store;
    private readonly IEc2Client _client;

    public Ec2Service(IConfigStore store, IEc2Client client)
    {
        _store = store;
        _client = client;
    }

    public IReadOnlyList<Ec2Tenant> ListTenants() => _store.Load().Tenants;

    public async Task<IReadOnlyList<Ec2InstanceRow>> ListInstancesAsync(string tenantId, CancellationToken cancellationToken = default)
    {
        var tenant = RequireTenant(tenantId);
        var live = await _client.ListAsync(tenant, cancellationToken).ConfigureAwait(false);
        if (live.Count > 0)
        {
            return Merge(tenant, live);
        }

        return tenant.Machines.Select(m => new Ec2InstanceRow
        {
            InstanceId = m.Id,
            Alias = m.Alias,
            Name = m.Alias,
            State = "unknown",
        }).ToList();
    }

    public Task StartAsync(string tenantId, string instanceId, CancellationToken cancellationToken = default) =>
        _client.StartAsync(RequireTenant(tenantId), instanceId, cancellationToken);

    public Task StopAsync(string tenantId, string instanceId, bool force, CancellationToken cancellationToken = default) =>
        _client.StopAsync(RequireTenant(tenantId), instanceId, force, cancellationToken);

    public Task RebootAsync(string tenantId, string instanceId, CancellationToken cancellationToken = default) =>
        _client.RebootAsync(RequireTenant(tenantId), instanceId, cancellationToken);

    private Ec2Tenant RequireTenant(string tenantId) =>
        ListTenants().FirstOrDefault(t => t.TenantId == tenantId)
        ?? throw new InvalidOperationException($"未找到租户: {tenantId}");

    private static IReadOnlyList<Ec2InstanceRow> Merge(Ec2Tenant tenant, IReadOnlyList<Ec2InstanceRow> live)
    {
        var alias = tenant.Machines.ToDictionary(m => m.Id, m => m.Alias, StringComparer.OrdinalIgnoreCase);
        foreach (var row in live)
        {
            if (alias.TryGetValue(row.InstanceId, out var name))
            {
                row.Alias = name;
            }
        }

        var known = live.Select(r => r.InstanceId).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var extra = tenant.Machines
            .Where(m => !known.Contains(m.Id))
            .Select(m => new Ec2InstanceRow { InstanceId = m.Id, Alias = m.Alias, Name = m.Alias, State = "not-found" });
        return live.Concat(extra).ToList();
    }
}

public sealed class ConfiguredOnlyEc2Client : IEc2Client
{
    public Task<IReadOnlyList<Ec2InstanceRow>> ListAsync(Ec2Tenant tenant, CancellationToken cancellationToken = default)
    {
        IReadOnlyList<Ec2InstanceRow> rows = tenant.Machines.Select(m => new Ec2InstanceRow
        {
            InstanceId = m.Id,
            Alias = m.Alias,
            Name = m.Alias,
            State = "configured",
        }).ToList();
        return Task.FromResult(rows);
    }

    public Task StartAsync(Ec2Tenant tenant, string instanceId, CancellationToken cancellationToken = default) =>
        Task.FromException(new InvalidOperationException("当前构建未启用 AWS 实时调用。请在 Windows 上配置有效凭证后使用 AWSSDK 客户端。"));

    public Task StopAsync(Ec2Tenant tenant, string instanceId, bool force, CancellationToken cancellationToken = default) =>
        StartAsync(tenant, instanceId, cancellationToken);

    public Task RebootAsync(Ec2Tenant tenant, string instanceId, CancellationToken cancellationToken = default) =>
        StartAsync(tenant, instanceId, cancellationToken);
}

public sealed class AwsQueryEc2Client : IEc2Client
{
    private readonly HttpClient _http;

    public AwsQueryEc2Client(HttpClient? http = null)
    {
        _http = http ?? new HttpClient();
    }

    public Task<IReadOnlyList<Ec2InstanceRow>> ListAsync(Ec2Tenant tenant, CancellationToken cancellationToken = default) =>
        SendAsync(tenant, "DescribeInstances", BuildInstanceParams(tenant.Machines.Select(m => m.Id)), cancellationToken)
            .ContinueWith(t => (IReadOnlyList<Ec2InstanceRow>)ParseDescribe(t.Result, tenant), cancellationToken);

    public Task StartAsync(Ec2Tenant tenant, string instanceId, CancellationToken cancellationToken = default) =>
        SendAsync(tenant, "StartInstances", new Dictionary<string, string> { ["InstanceId.1"] = instanceId }, cancellationToken)
            .ContinueWith(_ => { }, cancellationToken);

    public Task StopAsync(Ec2Tenant tenant, string instanceId, bool force, CancellationToken cancellationToken = default)
    {
        var parameters = new Dictionary<string, string> { ["InstanceId.1"] = instanceId };
        if (force)
        {
            parameters["Force"] = "true";
        }

        return SendAsync(tenant, "StopInstances", parameters, cancellationToken).ContinueWith(_ => { }, cancellationToken);
    }

    public Task RebootAsync(Ec2Tenant tenant, string instanceId, CancellationToken cancellationToken = default) =>
        SendAsync(tenant, "RebootInstances", new Dictionary<string, string> { ["InstanceId.1"] = instanceId }, cancellationToken)
            .ContinueWith(_ => { }, cancellationToken);

    private async Task<string> SendAsync(
        Ec2Tenant tenant,
        string action,
        IReadOnlyDictionary<string, string> extra,
        CancellationToken cancellationToken)
    {
        var parameters = extra.ToDictionary(kv => kv.Key, kv => kv.Value, StringComparer.Ordinal);
        parameters["Action"] = action;
        parameters["Version"] = "2016-11-15";
        var body = string.Join("&", parameters.OrderBy(kv => kv.Key, StringComparer.Ordinal)
            .Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));
        var endpoint = $"https://ec2.{tenant.Aws.Region}.amazonaws.com/";
        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint)
        {
            Content = new StringContent(body, Encoding.UTF8, "application/x-www-form-urlencoded"),
        };
        AwsV4.Sign(request, body, tenant.Aws, "ec2");
        using var response = await _http.SendAsync(request, cancellationToken).ConfigureAwait(false);
        var text = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"AWS EC2 {action} 失败 ({(int)response.StatusCode}): {TrimXml(text)}");
        }

        return text;
    }

    private static Dictionary<string, string> BuildInstanceParams(IEnumerable<string> ids)
    {
        var parameters = new Dictionary<string, string>(StringComparer.Ordinal);
        var index = 1;
        foreach (var id in ids)
        {
            parameters[$"InstanceId.{index}"] = id;
            index++;
        }

        return parameters;
    }

    private static List<Ec2InstanceRow> ParseDescribe(string xml, Ec2Tenant tenant)
    {
        var rows = new List<Ec2InstanceRow>();
        var alias = tenant.Machines.ToDictionary(m => m.Id, m => m.Alias, StringComparer.OrdinalIgnoreCase);
        foreach (var block in xml.Split("<item>").Skip(1))
        {
            var id = Extract(block, "instanceId");
            if (string.IsNullOrEmpty(id) || !id.StartsWith("i-", StringComparison.Ordinal))
            {
                continue;
            }

            rows.Add(new Ec2InstanceRow
            {
                InstanceId = id,
                Alias = alias.TryGetValue(id, out var name) ? name : "",
                Name = ExtractName(block),
                State = Extract(block, "name") is { Length: > 0 } state ? state : "unknown",
                InstanceType = Extract(block, "instanceType"),
                PublicIp = Extract(block, "ipAddress"),
                PrivateIp = Extract(block, "privateIpAddress"),
            });
        }

        return rows;
    }

    private static string Extract(string xml, string tag)
    {
        var open = $"<{tag}>";
        var start = xml.IndexOf(open, StringComparison.OrdinalIgnoreCase);
        if (start < 0)
        {
            return "";
        }

        start += open.Length;
        var end = xml.IndexOf("</", start, StringComparison.Ordinal);
        return end < 0 ? "" : xml[start..end].Trim();
    }

    private static string ExtractName(string xml)
    {
        var marker = "<key>Name</key>";
        var key = xml.IndexOf(marker, StringComparison.OrdinalIgnoreCase);
        return key < 0 ? "" : Extract(xml[key..], "value");
    }

    private static string TrimXml(string xml) =>
        xml.Length <= 400 ? xml : xml[..400];
}

public static class AwsV4
{
    public static string CanonicalQuery(IReadOnlyDictionary<string, string> parameters) =>
        string.Join("&", parameters.OrderBy(kv => kv.Key, StringComparer.Ordinal)
            .Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));

    public static void Sign(HttpRequestMessage request, string body, AwsCredentials credentials, string service)
    {
        var utc = DateTime.UtcNow;
        var amzDate = utc.ToString("yyyyMMddTHHmmssZ", CultureInfo.InvariantCulture);
        var dateStamp = utc.ToString("yyyyMMdd", CultureInfo.InvariantCulture);
        var payloadHash = Sha256Hex(body);
        request.Headers.Host = request.RequestUri!.Host;
        request.Headers.TryAddWithoutValidation("x-amz-date", amzDate);
        if (!string.IsNullOrEmpty(credentials.SessionToken))
        {
            request.Headers.TryAddWithoutValidation("x-amz-security-token", credentials.SessionToken);
        }

        var signedHeaders = "content-type;host;x-amz-date";
        var canonicalHeaders =
            $"content-type:application/x-www-form-urlencoded\nhost:{request.RequestUri.Host}\nx-amz-date:{amzDate}\n";
        var canonicalRequest = $"POST\n/\n\n{canonicalHeaders}\n{signedHeaders}\n{payloadHash}";
        var scope = $"{dateStamp}/{credentials.Region}/{service}/aws4_request";
        var stringToSign = $"AWS4-HMAC-SHA256\n{amzDate}\n{scope}\n{Sha256Hex(canonicalRequest)}";
        var signingKey = GetSignatureKey(credentials.SecretAccessKey, dateStamp, credentials.Region, service);
        var signature = ToHex(Hmac(signingKey, stringToSign));
        request.Headers.Authorization = AuthenticationHeaderValue.Parse(
            $"AWS4-HMAC-SHA256 Credential={credentials.AccessKeyId}/{scope}, SignedHeaders={signedHeaders}, Signature={signature}");
    }

    public static byte[] GetSignatureKey(string secret, string date, string region, string service)
    {
        var kDate = Hmac(Encoding.UTF8.GetBytes("AWS4" + secret), date);
        var kRegion = Hmac(kDate, region);
        var kService = Hmac(kRegion, service);
        return Hmac(kService, "aws4_request");
    }

    public static string Sha256Hex(string text) =>
        ToHex(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    private static byte[] Hmac(byte[] key, string data) =>
        HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(data));

    private static string ToHex(byte[] bytes) =>
        Convert.ToHexString(bytes).ToLowerInvariant();
}
