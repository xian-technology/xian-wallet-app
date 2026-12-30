. "$PSScriptRoot\ui.ps1"
if (!(Test-Path $exe) -or (Test-Path $walletFile)) { throw 'Expected an empty wallet after the offline test' }
Start-Wallet
try {
    Invoke-Control 'I already have a wallet'
    Invoke-Control 'Recovery phrase'
    Set-WalletText 'Recovery phrase' $env:XIAN_TEST_PHRASE
    Set-WalletText 'Password' 'desktop test password'
    Set-WalletText 'Repeat it' 'desktop test password'
    Invoke-Control 'Import recovery phrase'
    $null = Find-WalletControl '100 XIAN' Button
    Invoke-Control 'Receive'
    Invoke-Control 'Copy address'
    if ((Get-Clipboard -Raw) -ne $env:XIAN_TEST_SENDER) { throw 'Incorrect receive address' }
    'Receive and clipboard passed'
    Invoke-Control 'back' Hyperlink
    Invoke-Control 'Send'
    Set-WalletText 'Amount' '1.25'
    Set-WalletText 'To' $env:XIAN_TEST_SENDER
    Invoke-Control 'Review'
    $null = Find-WalletControl "You can't send tokens to your own address."
    Set-WalletText 'To' ('cd' * 32)
    Invoke-Control 'Review'
    Invoke-Control 'Edit'
    Set-WalletText 'To' $env:XIAN_TEST_RECIPIENT
    Invoke-Control 'Review'
    $null = Find-WalletControl $env:XIAN_TEST_RECIPIENT
    Invoke-Control 'Send transaction'
    $null = Find-WalletControl 'Transaction finalized.'
    Select-WalletTab 'Activity'
    Invoke-Control 'Send 1.25 XIAN'
    $null = Find-WalletControl 'Receipt'
    'Signed transfer and receipt passed'
} finally {
    [System.Windows.Forms.Clipboard]::Clear()
    Stop-Wallet
}
