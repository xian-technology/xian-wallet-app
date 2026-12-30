. "$PSScriptRoot\ui.ps1"
Install-Wallet
Start-Wallet
try {
    $password = 'desktop test password'
    $backupPassword = 'another test password'
    Invoke-Control 'Create wallet'
    Set-WalletText 'Password' $password
    Set-WalletText 'Repeat it' $password
    Invoke-Control 'Create wallet'
    Invoke-Control 'Show the words'
    Invoke-Control 'I saved it'
    Invoke-Control 'Later'
    Select-WalletTab 'Settings'
    $account = (Get-Content $walletFile -Raw | ConvertFrom-Json).accounts[0].publicKey
    if (!$account) { throw 'Missing saved account' }
    Invoke-Control 'Lock wallet'
    Unlock-Wallet 'wrong'
    $null = Find-WalletControl 'That password is not right.'
    Unlock-Wallet $password
    $null = Find-WalletControl 'Settings' TabItem
    Stop-Wallet
    Start-Wallet
    $null = Find-WalletControl 'Enter your password to unlock.'
    Unlock-Wallet $password
    Select-WalletTab 'Settings'
    'Created wallet, rejected wrong password and unlocked after restart'

    Invoke-Control 'Encrypted backup'
    Set-WalletText 'Backup password' $backupPassword
    Set-WalletText 'Repeat it' $backupPassword
    Invoke-Control 'Export backup'
    Invoke-Control 'Copy'
    $backup = Get-Clipboard -Raw
    if (($backup | ConvertFrom-Json).kind -ne 'xian-wallet-backup') { throw 'Copy failed' }
    Invoke-Control 'Save file'
    Complete-FileDialog
    $file = Join-Path $env:RUNNER_TEMP 'Test backup.json'
    Invoke-Control 'Save file'
    Complete-FileDialog $file
    if ((Get-Content $file -Raw) -ne $backup) { throw 'Saved file differs from clipboard' }
    Invoke-Control 'Replace this wallet'
    Invoke-Control 'Choose backup file'
    Complete-FileDialog $file
    Set-WalletText 'Password of that backup' $backupPassword
    Invoke-Control 'Import backup'
    Invoke-Control 'Replace'
    $null = Find-WalletControl 'Wallet imported.'
    Stop-Wallet
    Start-Wallet
    Unlock-Wallet $backupPassword
    Select-WalletTab 'Settings'
    if ((Get-Content $walletFile -Raw | ConvertFrom-Json).accounts[0].publicKey -ne $account) {
        throw 'Restore changed the account'
    }
    'Clipboard, cancel, save, open and restore passed'

    Invoke-Control 'Remove wallet'
    $null = Find-WalletControl 'This deletes the wallet'
    Invoke-Control 'Remove wallet'
    $null = Find-WalletControl 'I already have a wallet'
    if (Test-Path $walletFile) { throw 'Wallet data survived removal' }
    'Removal passed'
} finally {
    [System.Windows.Forms.Clipboard]::Clear()
    Stop-Wallet
}
