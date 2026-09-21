using System.Runtime.InteropServices;
using System.Text;
using YingpingToolbox.Core.Config;

namespace YingpingToolbox.Core.Secrets;

public sealed class WindowsCredentialStore : ISecretStore
{
    private readonly MemorySecretStore _memory = new();
    private readonly string _serviceName;

    public WindowsCredentialStore(string? serviceName = null)
    {
        _serviceName = serviceName ?? AppInfo.CredentialServiceName;
    }

    public string? Get(string key)
    {
        if (OperatingSystem.IsWindows())
        {
            var native = Native.Read($"{_serviceName}/{key}");
            if (!string.IsNullOrEmpty(native))
            {
                return native;
            }
        }

        return _memory.Get(key);
    }

    public void Set(string key, string? value)
    {
        _memory.Set(key, value);
        if (OperatingSystem.IsWindows())
        {
            Native.Write($"{_serviceName}/{key}", value ?? "");
        }
    }

    public void Hydrate(ConfigDocument document)
    {
        foreach (var tenant in document.Tenants)
        {
            tenant.Aws.SecretAccessKey = Coalesce(Get($"tenants.{tenant.TenantId}.aws.secret_access_key"), tenant.Aws.SecretAccessKey);
            var session = Get($"tenants.{tenant.TenantId}.aws.session_token");
            if (!string.IsNullOrEmpty(session))
            {
                tenant.Aws.SessionToken = session;
            }
        }

        document.Llm.ApiKey = Coalesce(Get("llm.api_key"), document.Llm.ApiKey);
        var mcp = Get("general.mcp_auth_token");
        if (!string.IsNullOrEmpty(mcp))
        {
            document.General.McpAuthToken = mcp;
        }

        foreach (var project in document.Env.Projects)
        {
            foreach (var profile in project.Profiles)
            {
                foreach (var secret in project.SecretVars)
                {
                    var stored = Get($"env.{project.Id}.{profile.ProfileId}.{secret}");
                    if (!string.IsNullOrEmpty(stored))
                    {
                        profile.Values[secret] = stored;
                    }
                }
            }
        }
    }

    private static string Coalesce(string? preferred, string fallback) =>
        string.IsNullOrEmpty(preferred) ? fallback : preferred;
}

file static class Native
{
    private const int CredTypeGeneric = 1;
    private const int CredPersistLocalMachine = 2;

    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredReadW(string target, int type, int reservedFlag, out IntPtr credentialPtr);

    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredWriteW(ref CREDENTIAL credential, int flags);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool CredFree(IntPtr credentialPtr);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct CREDENTIAL
    {
        public int Flags;
        public int Type;
        public string TargetName;
        public string? Comment;
        public long LastWritten;
        public int CredentialBlobSize;
        public IntPtr CredentialBlob;
        public int Persist;
        public int AttributeCount;
        public IntPtr Attributes;
        public string? TargetAlias;
        public string? UserName;
    }

    public static string? Read(string target)
    {
        if (!CredReadW(target, CredTypeGeneric, 0, out var ptr))
        {
            return null;
        }

        try
        {
            var cred = Marshal.PtrToStructure<CREDENTIAL>(ptr);
            if (cred.CredentialBlob == IntPtr.Zero || cred.CredentialBlobSize <= 0)
            {
                return null;
            }

            return Marshal.PtrToStringUni(cred.CredentialBlob, cred.CredentialBlobSize / 2);
        }
        finally
        {
            CredFree(ptr);
        }
    }

    public static void Write(string target, string secret)
    {
        var bytes = Encoding.Unicode.GetBytes(secret);
        var blob = Marshal.AllocHGlobal(Math.Max(bytes.Length, 1));
        try
        {
            if (bytes.Length > 0)
            {
                Marshal.Copy(bytes, 0, blob, bytes.Length);
            }

            var cred = new CREDENTIAL
            {
                Type = CredTypeGeneric,
                TargetName = target,
                CredentialBlobSize = bytes.Length,
                CredentialBlob = blob,
                Persist = CredPersistLocalMachine,
                UserName = Environment.UserName,
            };
            CredWriteW(ref cred, 0);
        }
        finally
        {
            Marshal.FreeHGlobal(blob);
        }
    }
}
