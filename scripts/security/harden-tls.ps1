#requires -RunAsAdministrator
<#
.SYNOPSIS
  在被管主机上禁用 TLS 1.0 / TLS 1.1（Schannel），并确保 TLS 1.2 可用。

.DESCRIPTION
  Windows 的 Schannel 协议开关位于：
    HKLMSYSTEMCurrentControlSetControlSecurityProvidersSCHANNELProtocols<协议><Client|Server>
  本脚本对 TLS 1.0 / TLS 1.1 写入 Disabled=1（客户端与服务端两侧都禁），
  并把 TLS 1.2 显式置为可用。幂等：可重复执行。

  典型用法（在本面板的「控制台」页远程执行，或在目标主机上手动执行）：
    powershell -ExecutionPolicy Bypass -File harden-tls.ps1

  注意：
    1) 需要管理员权限（写 HKLM）。
    2) 生效范围：新建的 TLS 连接立即生效；已运行的 IIS / 反代服务建议重启一次。
    3) 禁用后，仅支持 TLS 1.0/1.1 的老旧客户端将无法连接 —— 请先确认业务兼容性。

.PARAMETER StatusOnly
  只查看当前状态，不做任何修改。

.PARAMETER EnableLegacy
  反向操作：重新启用 TLS 1.0 / TLS 1.1（回滚用）。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File harden-tls.ps1 -StatusOnly
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [switch]$StatusOnly,
    [switch]$EnableLegacy
)

$ErrorActionPreference = 'Stop'
$base = 'HKLM:SYSTEMCurrentControlSetControlSecurityProvidersSCHANNELProtocols'
$legacy = @('TLS 1.0', 'TLS 1.1')

function Get-ProtocolState {
    param([string]$Name)
    $row = [ordered]@{ Protocol = $Name; Client = '默认(跟随系统)'; Server = '默认(跟随系统)' }
    foreach ($role in @('Client', 'Server')) {
        $key = Join-Path $base ($Name + '' + $role)
        if (-not (Test-Path -LiteralPath $key)) { continue }
        $props = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
        if ($null -eq $props) { continue }
        $names = $props.PSObject.Properties.Name
        if ($names -contains 'Disabled') {
            $row[$role] = if ([int]$props.Disabled -eq 1) { '已禁用' } else { '已启用' }
        }
        elseif ($names -contains 'Enabled') {
            $row[$role] = if ([int]$props.Enabled -eq 1) { '已启用' } else { '已禁用' }
        }
    }
    [pscustomobject]$row
}

function Set-ProtocolFlag {
    param([string]$Name, [string]$Role, [string]$Flag, [int]$Value)
    $key = Join-Path $base ($Name + '' + $Role)
    if (-not (Test-Path -LiteralPath $key)) {
        New-Item -Path $key -Force | Out-Null
    }
    New-ItemProperty -LiteralPath $key -Name $Flag -PropertyType DWord -Value $Value -Force | Out-Null
}

Write-Host '=== 当前 Schannel TLS 协议状态 ===' -ForegroundColor Cyan
$before = @()
foreach ($p in @('TLS 1.0', 'TLS 1.1', 'TLS 1.2')) {
    $before += Get-ProtocolState -Name $p
}
$before | Format-Table -AutoSize | Out-String | Write-Host

if ($StatusOnly) {
    Write-Host '（-StatusOnly：仅查看，未做任何修改）' -ForegroundColor Yellow
    exit 0
}

$changed = 0
foreach ($p in $legacy) {
    foreach ($role in @('Client', 'Server')) {
        $wantDisabled = -not $EnableLegacy
        $label = if ($wantDisabled) { '禁用' } else { '启用' }
        if ($PSCmdlet.ShouldProcess(("$p$role"), $label)) {
            if ($wantDisabled) {
                Set-ProtocolFlag -Name $p -Role $role -Flag 'Disabled' -Value 1
            }
            else {
                # 回滚：移除 Disabled 标记，交回系统默认
                $key = Join-Path $base ($p + '' + $role)
                if (Test-Path -LiteralPath $key) {
                    Remove-ItemProperty -LiteralPath $key -Name 'Disabled' -ErrorAction SilentlyContinue
                }
            }
            $changed++
        }
    }
}

# TLS 1.2 显式可用（避免某些基线把 1.2 也关掉）
foreach ($role in @('Client', 'Server')) {
    if ($PSCmdlet.ShouldProcess(('TLS 1.2' + $role), '启用')) {
        Set-ProtocolFlag -Name 'TLS 1.2' -Role $role -Flag 'Enabled' -Value 1
        Set-ProtocolFlag -Name 'TLS 1.2' -Role $role -Flag 'Disabled' -Value 0
        $changed++
    }
}

Write-Host ''
Write-Host '=== 变更后状态 ===' -ForegroundColor Cyan
foreach ($p in @('TLS 1.0', 'TLS 1.1', 'TLS 1.2')) {
    Get-ProtocolState -Name $p | Format-Table -AutoSize | Out-String | Write-Host
}

Write-Host ('共处理 {0} 项。' -f $changed) -ForegroundColor Green
if (-not $EnableLegacy) {
    Write-Host '提示：TLS 1.0/1.1 已禁用，仅支持旧协议的老客户端将无法连接；建议重启 IIS / 反代服务使其完全生效。' -ForegroundColor Yellow
}
exit 0
