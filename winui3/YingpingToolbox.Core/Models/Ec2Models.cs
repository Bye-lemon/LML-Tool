namespace YingpingToolbox.Core.Models;

public sealed class AwsCredentials
{
    public string Alias { get; set; } = "";
    public string Region { get; set; } = "us-east-1";
    public string AccessKeyId { get; set; } = "";
    public string SecretAccessKey { get; set; } = "";
    public string? SessionToken { get; set; }
}

public sealed class Ec2Machine
{
    public string Key { get; set; } = "";
    public string Id { get; set; } = "";
    public string Alias { get; set; } = "";
}

public sealed class Ec2Tenant
{
    public string TenantId { get; set; } = "";
    public AwsCredentials Aws { get; set; } = new();
    public List<Ec2Machine> Machines { get; set; } = [];
}

public sealed class Ec2InstanceRow
{
    public string InstanceId { get; set; } = "";
    public string Alias { get; set; } = "";
    public string State { get; set; } = "unknown";
    public string InstanceType { get; set; } = "";
    public string PublicIp { get; set; } = "";
    public string PrivateIp { get; set; } = "";
    public string Name { get; set; } = "";
}
