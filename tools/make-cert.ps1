# KeyDog 自签名代码证书（内网/自用）
# 用途：给安装包加 Authenticode 签名，让文件具备「可校验完整性 + 可查看发布者」的能力。
# 注意：自签名证书不会被 Windows 默认信任，SmartScreen 仍会提示「未知发布者」。
#       要彻底消除提示，必须换成受信任的 OV/EV 代码签名证书（付费，需企业实名）。
# 用法：powershell -ExecutionPolicy Bypass -File tools/make-cert.ps1
#       powershell -ExecutionPolicy Bypass -File tools/make-cert.ps1 -Trust   # 同时装入本机受信任根（仅本机有效）

param(
  [string]$Subject = "CN=KeyDog Self-Signed, O=KeyDog, C=CN",
  [string]$Password = "keydog-dev",
  [int]$Years = 3,
  [switch]$Trust
)

$ErrorActionPreference = 'Stop'
$outDir = Join-Path $PSScriptRoot '..\build\codesign'
$null = New-Item -ItemType Directory -Force -Path $outDir
$pfx = Join-Path $outDir 'keydog.pfx'
$cer = Join-Path $outDir 'keydog.cer'

Write-Host "[1/3] 生成代码签名证书：$Subject"
$cert = New-SelfSignedCertificate `
  -Type CodeSigningCert `
  -Subject $Subject `
  -CertStoreLocation 'Cert:\CurrentUser\My' `
  -KeyExportPolicy Exportable `
  -KeyUsage DigitalSignature `
  -KeyLength 2048 `
  -HashAlgorithm SHA256 `
  -NotAfter (Get-Date).AddYears($Years)

Write-Host "[2/3] 导出 PFX 与 CER"
$secure = ConvertTo-SecureString -String $Password -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $secure | Out-Null
Export-Certificate -Cert $cert -FilePath $cer | Out-Null

if ($Trust) {
  Write-Host "[3/3] 装入「受信任根」与「受信任发布者」（仅本机）"
  Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\CurrentUser\Root' | Out-Null
  Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\CurrentUser\TrustedPublisher' | Out-Null
} else {
  Write-Host "[3/3] 跳过信任安装（加 -Trust 可让本机把它当作可信发布者）"
}

Write-Host ""
Write-Host "PFX      : $pfx"
Write-Host "CER      : $cer"
Write-Host "密码     : $Password"
Write-Host "指纹     : $($cert.Thumbprint)"
Write-Host ""
Write-Host "打包时带签名："
Write-Host "  CSC_LINK=`"$pfx`" CSC_KEY_PASSWORD=`"$Password`" npx electron-builder --win"
