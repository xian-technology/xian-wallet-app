# Changelog

The headings set the next version, see the
[changelog rules](https://github.com/xian-technology/xian-meta/blob/main/docs/REPO_CONVENTIONS.md#changelog).
Earlier releases are on [GitHub](https://github.com/xian-technology/xian-wallet-app/releases).

## Unreleased

### Breaking

- Use verified public pool ranges for private sync and binary deposits and withdrawals. A configured wallet can issue invoices locally.

## 0.10.0 - 2027-01-01

### Breaking

- **Signing requires a saved chain ID.** For a network without one, ask
  the operator for the expected ID and enter it in **Settings → Networks**.
  The wallet checks the ID against a fresh response from the node before
  signing. New wallets start with `xian-local-1` on `127.0.0.1:26657`.

### Changed

- GitHub releases contain the five installers and `SHA256SUMS`. Android
  downloads use the name `xian-wallet-app-0.10.0-android.apk` for this
  release. The Expo export and build metadata are available in the
  `android-export` artifact of the release workflow for 14 days.
- **Max** uses the full balance on free networks. On paid networks it
  leaves room for the fee budget, including the margin, within the
  network's chi limit. Reviews show estimated fees separately from any
  higher fee limit. If the wallet cannot verify the fee policy, reconnect
  before using **Max**.
- Site payments wait until the wallet can read previous requests and save
  the new transaction hash, including for manual approvals. After storage
  recovers, approve again. Repeated requests get the saved hash and an
  indication of whether submission was confirmed.

### Fixed

- **The Linux wallet opens on computers where WebKit cannot use the graphics
  driver.** Version 0.9.0 stopped there with `Could not create GBM EGL display`.
  The wallet now draws without the graphics driver. To use it anyway, start the
  wallet with `WEBKIT_DISABLE_DMABUF_RENDERER=0`.
- **The desktop wallet says why it cannot start** in a message on the screen.
  Before, the reason only appeared in a terminal.
- A delayed WalletConnect check can no longer reopen an expired review,
  approve an expired connection or start a payment for a request that
  expired while the wallet was checking the network or signing.
- WalletConnect separates reviews from sites that use the same request ID
  and handles simultaneous deliveries of one request once. Each review
  gets its own tap delay and trust choice.
- WalletConnect checks the sender a site names before preparing a transaction
  or sending a call. A saved rule stays with the approved account and chain
  if you switch wallets before the site receives its answer.
- Private payments show a short explanation for recognized refusals and
  tell you to check the status when the outcome is uncertain. Node response
  text stays out of these notices, including in Advanced calls and results
  sent to sites.
- Activity keeps private payment records and node messages out of pending,
  failed and indexed payment details. The next local journal update removes
  these fields from older entries without changing payment recovery data.
- Editing a network's chain ID clears the previous chain's balances,
  staking data and names even when the node URL stays the same.
  Saved payments stay with the configured chain. Older local entries
  without a saved chain ID remain visible as **Chain unknown** without
  an explorer link.
- **Activity** warns when the node supplies incomplete transaction data.
  Transaction details and swap reviews now show all 30 decimal places
  when the amount needs them.
- A late fee estimate cannot reopen an old transaction review after a lock,
  an account or network switch, or a more recent review.
- **Trade** disables the approval button when there is too little to swap or the route is unavailable.
- **Trade, staking and names** cancel approvals if you lock the wallet, change accounts or switch networks while the fee is being estimated.
- **Activity** keeps new payments visible if an earlier refresh finishes late.
- **Max** can send XIAN when more than half the balance is needed for the fee.
- **Current network** lines up the RPC URL, chain ID and dashboard in one
  column. The panel and network forms now use the shorter **Chain ID** label.
- The bottom tabs have equal space above the icons and below the labels.

## 0.9.0 - 2026-12-30

### Added

- **Use Xian Wallet on Windows, macOS and Linux.** The desktop app uses the same
  screens as the phone app. To bring your accounts over, save an encrypted backup
  on your phone and open it on the computer with its backup password. Download
  the Windows x64 installer, the universal Mac disk image or the Linux x64
  AppImage or Debian package from [the wallet page](https://xian.technology/use#desktop-wallet).
- **A name can be yours forever.** When you get or renew a name, you choose between 1 year and
  forever, where the network offers it. A name forever is paid once and has nothing to renew.
- **Xian Names is under Apps**, where you find, buy and auction names on `names.xian.technology`.

### Fixed

- **Desktop focus follows the shape of the controls.** Passwords have one
  focus border around the whole field. Long pages have a slim scrollbar, and
  the background logo no longer makes a short lock screen scroll.
- **Screen readers identify the desktop wallet by name.** The window keeps the
  title Xian Wallet and decorative icons stay out of button and tab names.
- **The wallet notices when its network is gone.** After the first answer it took a node for
  reachable until the app was closed, so Home never said that the network cannot be reached.
- **An old private key leads to its new keys right after the import**, as a recovery phrase does.
  Before, that page was skipped and only a notice on Home was left.

## 0.8.0 - 2026-12-29

### Added

- **Apps shows what you can use, not only what is connected.** The page lists the apps for Xian
  on the network in use, like SnakX and Xian DAO, and opens them with one tap. All eight apps
  have an address on `xian-mainnet-1`; other networks show none.
- **The wallet leads you through its setup.** A new wallet counts its steps. If no network
  answers afterwards, a page asks for the address of a node, instead of ending on a wallet that can't
  reach anything. The step waits if you close the app.
- **A restored account says by itself what it needs**, for example its backup file, and leads
  there. Before, you had to find a notice on Home.
- **Open an account from a file**, under Accounts and from the first page of a new wallet. Before,
  the start page refused the file of a single account.
- Home tells an empty account how it gets XIAN.

### Changed

- Connected apps are at the top of the same page. **⋯** shows what an app may do, what it runs
  without asking, up to which fee and for which account, and ends the connection or a single rule.
- **Scan code** is at the top of Apps. You paste a WalletConnect URI there too.
- **Change keys works for every account**, in the same three steps. For an account with a backup
  file, the last step asks for that file. The wallet sends once and follows the change by itself.
- Encrypted backup shows the export first. Replacing the wallet with a backup is folded away.
- **Settings, Hybrid account keys is gone**, the page with ten buttons. Two rare tasks on it are now only
  in the command line wallet: enrolling an address on test networks with older rules, and files that hold
  only recovery keys.

### Fixed

- On an iPhone, a request from a site never appeared if another sheet was open at that moment.
  Now it takes the place of that sheet, which comes back after your answer.
- The wallet no longer says that it may not use the camera while the phone still asks you.
- Keys are not handed over anymore if the wallet is locked while it prepares the backup file.
- The question before you remove an account no longer promises that the recovery phrase brings back
  an account that came from a file.
- Preparing, checking and sending new keys no longer takes minutes for an account with a backup file:
  the wallet checked the same stored keys again and again.
- On Android, the back button on the page with your new recovery phrase closed the wallet and
  skipped the words. Now the page stays until you choose a button.
- The message about an address with `http://` says what is wrong and where to allow it.

## 0.7.1 - 2026-12-28

### Changed

- **You can share your address without a network.** The new address of an account is on Home and
  under Receive at once, also if the wallet has never reached the network. A note says so until
  the network has confirmed it. XIAN that somebody sends there is yours as soon as you are online.
  Connected sites get the address only after that.

## 0.7.0 - 2026-12-28

### Added

- **A new account is ready at once, also on a strict network.** There is nothing to register
  and nothing to pay: you see the address, receive XIAN and send like with every other wallet.
  The twelve words bring all accounts back, in every Xian wallet.
- The wallet shows the address that works on the network in use, and tells connected sites
  when it changes. It never shows an address that can't be used there. If a node suddenly
  says something else about a network than before, the address stays and the wallet warns.
- A wallet made from a private key can add accounts. It gets a recovery phrase for them.
- **Staking**, under Settings and on the page of XIAN: choose a validator, stake, collect
  rewards, take stake out and move it to the wallet when it is free. The wallet shows
  what a stake is worth now, says before each step what it does and costs, keeps enough
  XIAN for the fees of taking everything out, and reminds you of stake that is free.
- **Protect your account**: an account from the old network gets new keys in three
  steps. The wallet saves a backup file, checks that it opens and then sends the
  change for the cost it shows. You can stop at any point and go on later.
- The wallet finds the accounts of a recovery phrase that you used before, also those that
  older wallets made in another way.
- Before an old account has its new keys, sending, swapping, names, private XIAN
  and requests of sites say so and lead to this step.
- **Settings, Hybrid account keys** reads the file that was saved under "Protect your
  account", to change, recover or restore the keys of that account.
- **Settings, Change keys** gives an account of the recovery phrase other keys, for somebody who
  fears that another person saw the words. The address stays, no old backup file is needed, and the
  wallet opens the new file before it sends anything. The page says first that a new wallet is
  the safer way, because all other accounts of the same words stay open.
- If the keys of an account were changed in another wallet, the page that says so opens the
  backup file at once. The account keeps its name and its place.
- After you approve a transaction for a site, the message links to it in the
  explorer.
- Private XIAN turns on with one tap. The profile of the node operator is only
  needed to restore while the node is offline.
- **Prepare for spending** helps when private XIAN is one single piece, which
  cannot be paid out alone.

### Changed

- **Create a new hybrid account** is gone from the settings: every new account has these keys.
- After an outage, the app notices within five seconds that the node is back, not after up to thirty.
- Paying or cancelling a payout of the treasury shows the amount, the token and the
  recipient. These calls are asked every time, whatever was approved for a site before.
- Adding private XIAN is two guided steps, with the fee limit filled in and
  shown in XIAN. The wallet says before a payment when the public account cannot
  pay for it.
- A private withdrawal goes to your own account when you name no other.

### Fixed

- Activity lists a payment from the moment it goes out, also when the phone closes the app before
  the answer comes. A transaction that the node refused is listed as failed.
- The wallet no longer keeps the phone busy while it checks the keys of an account. On a slow phone the
  checks ran into each other, so the notice about the keys never appeared.
- The wallet no longer calls the recovery phrase the only way back. An account with new
  keys opens only with its backup file, and the page with the words says so.
- On an iPhone, the buttons of all pages no longer go dead when you go back and press
  a tab while the page still slides away.
- After a transaction got lost on its way, you can send again after ten minutes
  without closing the app. The wallet also remembers it when the app was closed,
  so another transaction does not silently take its place.
- The app no longer opens or replaces a wallet that a newer version saved. It
  leaves the data alone and asks for the update.
- The wallet introduces itself to sites with the address of the Xian website.
- A token logo drawn on the chain can no longer load anything from another
  server, and comes before a logo on the web. Its owner saw who opened the
  wallet.
- A balance that cannot be read shows as unknown, not as 0, and no longer says
  that you have too little for a swap.
- A swap no longer takes a route through a token that charges a fee on
  transfers. The exchange refuses it, so the pair looked untradable.
- A site that sent a prepared transaction gets its hash also when the app was
  closed right after sending. You were asked again, and the site was told that
  the payment had failed.
- A request shows how long a blank in its text is. A site could push the rest of
  a message out of sight with a long row of spaces.
- A comma typed into an amount shows as a point at once, and a pasted amount
  with a comma is refused. The wallet read "1,000" as 1, while it shows a
  thousand the same way.
- A transaction you approved for a WalletConnect site can no longer be sent a
  second time after the app was closed before the site had its answer.
- The wallet can hold the keys of any number of hybrid accounts. With about 17,
  earlier keys included, it could not save another one.
- Adding an account no longer undoes what changed in the wallet meanwhile, such
  as a rule you had just revoked.
- When you decline a request, the site hears it in the same words as from the
  browser wallet. The IDE warned that the transaction may have been sent.
- A WalletConnect request the site has given up on is no longer carried out, by
  you or by an auto-approval rule. The site asks again, so you could have paid
  twice.
- A site can no longer rename XIAN in your token list, or fill the wallet with a
  token whose name or icon is too large to store.
- **Approve** and **Connect** wait half a second, so a site cannot bring its
  question up right under a tap that was meant for something else.
- When an earlier transaction got lost, the app says what to do.
- A private payment that the node refuses no longer blocks private XIAN.
- Tapping anywhere on a message with a link opens the link.
- **Lock wallet** locks at once, also while the node is slow, and a page that
  was still loading no longer opens the wallet again or brings back the network
  you left.
- The swap page no longer reloads all markets twice a minute, which blocked its
  button and hid messages. It follows your balances quietly.
- A transaction sent for a site is no longer reported as failed when only the
  answer to the site got lost. The site could have sent it again.
- A request from a site still shows when the node cannot be reached.
- A link that connects nothing no longer replaces the connection waiting for
  you to unlock.
- Importing a backup ends the connections of the wallet it replaces.
- **Receive** no longer says "account operation in progress" when the node is
  slow or comes back.
- Private XIAN no longer reports "Wallet changed before saving" when balances
  were updated at the same moment.
- **Contract call** reads arguments the contract calls `list[str]` or
  `dict[str, int]` as a list or dict. They were sent as plain text.
- The approval of a site's request shows its arguments also when one of them is
  a very large number. It showed "[object Object]" instead, and a site could
  bring that about. The review of your own contract calls had the same gap.
