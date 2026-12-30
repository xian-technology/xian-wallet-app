$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Only run on a disposable GitHub-hosted Windows runner'
}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$ui = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]
$exe = Join-Path $env:LOCALAPPDATA 'Xian Wallet\xian-wallet.exe'
$vault = Join-Path $env:LOCALAPPDATA 'org.xian.wallet.desktop\wallet'
$walletFile = Join-Path $vault xian_wallet_state

function Start-Wallet {
    $script:proc = Start-Process $exe -PassThru
    $until = (Get-Date).AddSeconds(30)
    do {
        Start-Sleep -Milliseconds 250
        $proc.Refresh()
    } until ($proc.MainWindowHandle -ne 0 -or (Get-Date) -gt $until)
    if (!$proc.MainWindowHandle) { throw 'Wallet window did not appear' }
    $script:root = $ui::FromHandle($proc.MainWindowHandle)
    "Window $($proc.MainWindowTitle) $($root.Current.BoundingRectangle)"
}

function Find-WalletControl([string]$Label, [string]$Kind='') {
    $until = (Get-Date).AddSeconds(14)
    do {
        try {
            $controls = $root.FindAll($scope::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
            $items = @($controls | Where-Object {
                (!$Kind -or $_.Current.ControlType.ProgrammaticName -eq "ControlType.$Kind") -and
                    ([string]$_.Current.Name).IndexOf($Label, [StringComparison]::OrdinalIgnoreCase) -ge 0
            })
            if ($items.Count) { return $items[-1] }
        } catch [System.Windows.Automation.ElementNotAvailableException] {
            # A transition replaced the control. Read the new tree.
        }
        Start-Sleep -Milliseconds 200
    } until ((Get-Date) -gt $until)
    throw "Not found $Kind $Label"
}

function Invoke-Control([string]$Label, [string]$Kind="Button") {
    $item = Find-WalletControl $Label $Kind
    $item.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Start-Sleep -Milliseconds 350
}

function Set-WalletText([string]$Label, [string]$Value) {
    $item = Find-WalletControl $Label Edit
    $item.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Value)
    Start-Sleep -Milliseconds 250
}

function Install-Wallet {
    if ((Test-Path $vault) -or (Test-Path $exe)) { throw 'Expected a fresh Windows profile' }
    $installer = (Get-ChildItem src-tauri/target/release/bundle/nsis/*.exe).FullName
    $setup = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw 'NSIS installation failed' }
    $command = (Get-Item 'HKCU:\Software\Classes\xianwallet\shell\open\command').GetValue('')
    if (!$command.Contains($exe)) { throw 'Protocol registration failed' }
    'Installed and registered protocol'
}

function Select-WalletTab([string]$Label) {
    $item = Find-WalletControl $Label TabItem
    $pattern = [System.Windows.Automation.SelectionItemPattern]::Pattern
    $item.GetCurrentPattern($pattern).Select()
    $until = (Get-Date).AddSeconds(5)
    do {
        Start-Sleep -Milliseconds 150
        $tab = Find-WalletControl $Label TabItem
        if ($tab.GetCurrentPattern($pattern).Current.IsSelected) { return }
    } until ((Get-Date) -gt $until)
    throw "Tab selection failed for $Label"
}

function Stop-Wallet {
    if (!$proc.CloseMainWindow() -or !$proc.WaitForExit(12000) -or $proc.ExitCode -ne 0) { throw 'Close failed' }
}

function Unlock-Wallet([string]$Password) {
    Set-WalletText 'Password' $Password
    Invoke-Control 'Unlock'
}

function Complete-FileDialog([string]$FileName) {
    $window = [System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new($ui::ProcessIdProperty, $proc.Id),
        [System.Windows.Automation.PropertyCondition]::new($ui::ClassNameProperty, '#32770')
    )
    $end = (Get-Date).AddSeconds(15)
    do {
        Start-Sleep -Milliseconds 200
        $dialog = $root.FindFirst($scope::Descendants, $window)
        if (!$dialog) { $dialog = $ui::RootElement.FindFirst($scope::Children, $window) }
    } until ($dialog -or (Get-Date) -ge $end)
    if (!$dialog) { throw 'No wallet file dialog opened' }
    # Alt+N focuses File name in the English Windows common dialog.
    Write-Output "Found $($dialog.Current.Name)"
    if ($FileName) {
        Start-Sleep -Milliseconds 250
        Set-Clipboard -Value $FileName
        [System.Windows.Forms.SendKeys]::SendWait('%n')
        Start-Sleep -Milliseconds 250
        [System.Windows.Forms.SendKeys]::SendWait('^a^v')
        Start-Sleep -Milliseconds 350
        [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
    } else {
        [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
    }
    Start-Sleep -Milliseconds 800
}
