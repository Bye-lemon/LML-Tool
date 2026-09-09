param([string]$OutputPath = "src-tauri/tauri.release.generated.json")
$ErrorActionPreference = "Stop"

# CI only. Never print private key material, passwords or certificate bytes.
$repoRoot = Split-Path $PSScriptRoot -Parent
$desktopConfig = Get-Content -LiteralPath (Join-Path $repoRoot "src-tauri/tauri.conf.json") -Raw | ConvertFrom-Json
$packageConfig = Get-Content -LiteralPath (Join-Path $repoRoot "package.json") -Raw | ConvertFrom-Json
if ($desktopConfig.version -ne $packageConfig.version) { throw "Frontend and desktop versions differ." }
if ($env:GITHUB_REF_TYPE -ne "tag") { throw "Run the release workflow from an existing version tag, not a branch." }
if ($env:GITHUB_REF_NAME -ne "v$($desktopConfig.version)") { throw "Release tag must match the app version." }
if ([string]::IsNullOrWhiteSpace($env:LML_UPDATER_PUBLIC_KEY)) { throw "Set the LML_UPDATER_PUBLIC_KEY repository variable." }
if ([string]::IsNullOrWhiteSpace($env:TAURI_SIGNING_PRIVATE_KEY)) { throw "Set the TAURI_SIGNING_PRIVATE_KEY repository secret." }
if ([string]::IsNullOrWhiteSpace($env:WINDOWS_CERTIFICATE_BASE64) -or [string]::IsNullOrWhiteSpace($env:RUNNER_TEMP)) {
  throw "A Windows signing certificate and an isolated CI runner are required for release signing."
}

$certificatePath = Join-Path $env:RUNNER_TEMP "lml-release-certificate.pfx"
try {
  [IO.File]::WriteAllBytes($certificatePath, [Convert]::FromBase64String($env:WINDOWS_CERTIFICATE_BASE64))
  $passwordText = if ($null -eq $env:WINDOWS_CERTIFICATE_PASSWORD) { "" } else { $env:WINDOWS_CERTIFICATE_PASSWORD }
  $password = [Security.SecureString]::new()
  foreach ($character in $passwordText.ToCharArray()) { $password.AppendChar($character) }
  $imported = @(Import-PfxCertificate -FilePath $certificatePath -CertStoreLocation Cert:\CurrentUser\My -Password $password | Where-Object HasPrivateKey)
  if ($imported.Count -ne 1) { throw "The PFX must contain one signing certificate with its private key." }
  if ($imported[0].NotAfter -le (Get-Date)) { throw "The Windows signing certificate has expired." }
  $thumbprint = $imported[0].Thumbprint
} finally {
  if (Test-Path -LiteralPath $certificatePath) { Remove-Item -LiteralPath $certificatePath -Force }
}

$releaseConfig = @{
  bundle = @{
    createUpdaterArtifacts = $true
    windows = @{ certificateThumbprint = $thumbprint; digestAlgorithm = "sha256"; timestampUrl = "http://timestamp.digicert.com" }
  }
  plugins = @{ updater = @{ pubkey = $env:LML_UPDATER_PUBLIC_KEY.Trim() } }
}
$destination = [IO.Path]::GetFullPath((Join-Path $repoRoot $OutputPath))
if (-not $destination.StartsWith($repoRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Generated release config must remain inside the checkout." }
[IO.File]::WriteAllText($destination, ($releaseConfig | ConvertTo-Json -Depth 6), [Text.UTF8Encoding]::new($false))
Write-Output "Signing configuration is ready."
