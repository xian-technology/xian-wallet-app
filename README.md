# xian-wallet-app

[![CI](https://github.com/xian-technology/xian-wallet-app/actions/workflows/validate.yml/badge.svg)](https://github.com/xian-technology/xian-wallet-app/actions/workflows/validate.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

`xian-wallet-app` is the Xian wallet for Android, iOS, Windows, macOS and Linux.
The Expo app and the [Tauri 2 desktop app](#desktop) share the same React Native
screens, wallet controller and Xian SDK. Use them to hold accounts, send, receive
and swap tokens, and approve requests from websites through WalletConnect.

The [user guide](https://docs.xian.technology/tools/xian-wallet-app) explains
the app screen by screen. The other wallets are
[`xian-wallet-browser`](https://github.com/xian-technology/xian-wallet-browser) and
[`xian-wallet-cli`](https://github.com/xian-technology/xian-wallet-cli).

## Overview

```mermaid
flowchart LR
  App["Android and iOS"] --> Screens["Wallet screens"]
  Desktop["Tauri + React Native Web"] --> Screens
  Screens --> Controller["Wallet controller"]
  Controller --> Storage["Local wallet state"]
  Controller --> Session["Unlocked session"]
  Controller --> Client["@xian-tech/client"]
  Client --> Node["Xian node"]
  Controller --> NetworkPresets["Network presets"]
  Activity["Activity and balances"] --> Client
  AdvancedTx["Advanced contract call"] --> Client
  Dapp["WalletConnect dapp"] --> WC["WalletConnect sessions"]
  WC --> Controller
```

| Task | Screen | Notes |
| --- | --- | --- |
| Create or restore a wallet | `Setup` | from a new or existing recovery phrase, a private key or an encrypted backup |
| Lock and unlock | `Lock` | password on all platforms, optional biometrics on phones. **Settings → Auto-lock** defaults to 5 minutes |
| Receive | `Receive` | address and QR code, checked against the network's account policy |
| Send, also to names | `Send` | estimates chi, sends, refreshes balances |
| Swap tokens | `Trade` | uses the DEX contract `con_dex`, with slippage and deadline; asks to approve the token first when needed |
| See balances | `Home`, `TokenDetail` | live transfers of up to 16 shown tokens over one WebSocket, and a full read on return and every 30 seconds; unlisted tokens appear as "Found on your address" where the node keeps an index |
| Balance in another currency | `Home` | tap the XIAN balance; the price comes from the DEX pool with the network's dollar token, other currencies from `api.frankfurter.dev` |
| Activity | `Activity` | the history the network keeps, and what this device sent, with signed private payments |
| Pay and receive privately | `PrivatePayments` | native XIAN with one-time invoices; see [Private XIAN](#private-xian) |
| Names and pictures | `names/` screens | register, renew and show XSC-006 names |
| Staking | `staking/` screens | stake with a validator, collect rewards, take out |
| Find and connect apps | `Apps` | open the apps for Xian on this network, pair by QR code or `wc:` URI, approve exactly the scopes shown, disconnect sessions |
| Call any contract | `AdvancedTx` | loads the methods, checks the arguments, estimates chi |
| Networks | **Settings → Networks** | RPC and dashboard presets |
| Encrypted backup | **Settings → Encrypted backup** | share or save a file; import a file or pasted JSON |

## Quick Start

To use the wallet on Android, download `xian-wallet-app-<version>-android.apk`
from the [latest release](https://github.com/xian-technology/xian-wallet-app/releases)
and check the file against its entry in `SHA256SUMS` before installing.

For any platform, install Node.js and check out
[`xian-js`](https://github.com/xian-technology/xian-js) beside this repository.
Start in `xian-wallet-app` and build the SDK first.

```bash
cd ../xian-js
npm ci
npm run build

cd ../xian-wallet-app
npm ci
```

### Desktop

Install stable Rust with Cargo and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/)
for the system you are building on.

| Platform | Required tools |
| --- | --- |
| Windows | Microsoft C++ Build Tools with **Desktop development with C++**, the MSVC Rust toolchain and WebView2 |
| macOS 14 or later | Xcode Command Line Tools (`xcode-select --install`) |
| Linux | The development packages for your distribution, including WebKitGTK 4.1 and GTK 3 |

```bash
npm run desktop          # export the UI and run the native app
npm run desktop:build    # build packages for the current system
```

Run `npm run desktop` again after editing the UI. Both commands bundle local files
and work without a running Metro server. `npm run desktop:export` only prepares the
assets in `dist/`. The wallet needs the native host for storage and file dialogs.
By default, Tauri writes packages under `src-tauri/target/release/bundle/`.
The targets are an NSIS installer for Windows, an app and DMG for macOS,
and a Debian package and AppImage for Linux.
The Windows installer and Linux packages are unsigned. The macOS build uses
an ad hoc signature and is not notarized. Windows or macOS may warn you or
block installation. Check the file against the release’s `SHA256SUMS` before
installing. The checksums verify the download, not the publisher’s identity.

### Android and iOS

Android builds need Java 17 and an Android SDK. iOS builds need Xcode, and the
app runs on iOS 16.4 or later.

```bash
npm run start            # Expo dev server
npm run android          # build and run on a connected device or emulator
npm run ios              # build and run on the iOS simulator
```

Keep Metro running in one terminal and use a second one for tests or native
rebuilds.

## Connecting to a Local Node

Start a [localnet](https://github.com/xian-technology/xian-stack#quick-start), then
set the wallet's network preset to its RPC port (37000 by default). The address
depends on the device:

| Device | Host to use |
| --- | --- |
| Desktop running the node | `http://127.0.0.1:<port>` |
| iOS simulator | `http://127.0.0.1:<port>` |
| Android emulator | `http://10.0.2.2:<port>` |
| Phone | the LAN address of your computer, such as `http://192.168.1.50:<port>` |

The localnet listens on loopback only, so a phone needs a separate tunnel. A
new wallet starts with `http://127.0.0.1:26657` and chain ID `xian-local-1`.
For a different network, get its expected chain ID from the operator. Enter it
in **Settings → Networks**, including for a local RPC proxy. An older preset
without an ID needs this step before signing. The wallet verifies the ID
against a fresh reply from the node. Network resets that reuse both the
URL and chain ID cannot be distinguished by this check.

## Behavior to Know

**Reviews.** A simple send puts hex recipients into their lowercase form before the
review. Transfer, call and swap reviews are bound to their account and network; a
change needs a fresh review. Transfers and calls use `xian_vm_v2`; enter exact
amounts as decimal text.

**Fees and Max.** A simulation reports the cost of the chi used. The network
can reserve more for the supplied budget and charge for some unused chi.
A paid network's **Max** leaves room for the budget. On a free network, Max
can use the full balance. The wallet checks the committed fee policy when
a simulation lacks fee details. An unavailable fee is never treated as zero.
Private payments still require a paid network and a verified pool.

**Lost replies.** If a transaction loses its reply, the wallet looks for a receipt
with the hash of what it signed. Without one the transaction stays pending and the
review cannot send again. Check Activity for the outcome. If you need another
transaction, choose **Edit** and review it again.

**WalletConnect retries.** A site payment needs a readable payment history
and a saved transaction hash before it can leave the wallet. If either check
fails, even manual approval cannot send. Check device storage, then approve
the waiting request again. Ordinary wallet transfers and other site requests
do not need this history. If a reply was lost, the wallet returns the saved
hash on redelivery, even after restart. A prepared hash alone does not prove
submission. Check Activity or the node for that hash before starting a new
payment.

**Nonces.** Screens and WalletConnect share the SDK's automatic nonces for each
network, including the pause after an uncertain send.

### Private XIAN

**Send → Pay privately** and **Receive → Receive privately** pay and receive native
XIAN on a network with the private pool. The wallet asks
the node you selected, so turn it on with one you run or trust. A one-time invoice travels as an `.xmi` file or as text,
and both sides can compare its SHA-256 fingerprint. **Settings → Private XIAN** has
the balance, the encrypted backup, funding and withdrawals. The fee payer and the
time of a transaction are public. Keep the encrypted private wallet file and its
password in separate places. The
[private wallet guide](https://docs.xian.technology/tools/xian-wallet-app#private-xian)
covers fees, funding and recovery.

### Accounts

A new account is ready at once, on every network: its address is shown as soon as the
wallet has reached the network once, and there is nothing to register or to pay. The
twelve words bring all accounts back, here and in the other Xian wallets.

- An account of a phrase has two addresses: one for strict networks and one for all others.
  The wallet shows the one that works on the network in use, and connected sites get it.
- An address that can't be used on a network is never shown. If a node suddenly says something
  else about a network than the wallet learned before, the wallet keeps the address and warns.
- On a strict network, a new account can't sign messages for sites. Sending works.

**Settings → Change keys** gives an account other keys in three steps, once it has sent
something: save the new backup file, open it once, confirm the price. For an account of the
twelve words, the words hold the authority for it. An account that has a backup file needs that
file for the last step. Afterwards only the new file opens the account.

**Settings → Accounts → Open an account from a file** adds an account whose keys are in a file.
When the node cannot be reached, Receive shows the QR code with a notice that the address is not
checked; it hides the code only when the node refuses the address. Enrolling an address on a test
network with older rules, and files that hold only recovery keys, are left to the
[command line wallet](https://docs.xian.technology/tools/xian-wallet-cli#approve-offline-and-change-keys).

## Principles

- **The wallet is a product, not an SDK example.** UX, recovery, secure storage and
  approval flows live here.
- **Secrets stay encrypted on the device.** The controller encrypts mnemonics and
  private keys before saving them. Phones use AsyncStorage and keep the session
  key in `expo-secure-store`. On desktop the Rust host stores wallet data in the
  app's data directory. The unlocked session lives only in memory. Restarting
  the desktop wallet always requires the password.
- **Password-protected storage.** Vaults and backups use AES-256-GCM with
  PBKDF2-SHA256 at 600,000 iterations. Readers accept 600,000 through 2,000,000 and
  check the encryption parameters before they derive a key.
- **Dapp authority is explicit.** WalletConnect grants exactly the methods shown for
  approval, on the active chain, and rechecks the session before every
  request. Each app has its own request IDs. A repeated delivery shares the
  original review, and a call that names an expected sender must match the
  session account. A rule you save stays with that account and chain.
  Expired proposals and requests stay closed when a network check finishes
  late. Disconnecting a site cancels its pending reviews. The wallet checks
  expiry again before recording a payment for broadcast. Once that step
  starts, the payment can still go through.
  Signed messages are bound to the chain and account.
- **The SDK lives elsewhere.** Wire formats, RPC contracts and signing come from
  `xian-js`. Changes to them land there first.
- **Red means attention.** It is kept for signing and for what needs the user; other
  main actions are ink.
- **Independent releases.** The app ships on its own schedule.

## Key Directories

- `App.tsx`, `index.ts` — root component and Expo entrypoint
- `src-tauri/` — desktop host, capabilities and packaging
- `src/desktop/` and `.web.*` modules — desktop adapters for the shared app
- `src/screens/` — one file per screen, with `settings/`, `names/` and `staking/`
- `src/navigation/` — stack and tab navigators
- `src/components/` — shared UI (`Screen`, `Card`, `Row`, `Button`, `Sheet`, …);
  screens are built from these and set no colours or fonts of their own
- `src/lib/` — the wallet logic
  - `wallet-context.tsx`, `wallet-controller.ts` — state, lock, accounts, networks
  - `storage.ts`, `preferences.ts`, `biometrics.ts`, `wallet-backup.ts` — storage,
    unlocking and backups
  - `rpc-client.ts`, `dex.ts` — node access and swaps
  - `walletconnect.ts`, `walletconnect-policy.ts`, `signing-policy.ts` — sessions
    and what a site may ask for
  - `tx-classify.ts`, `runtime-input.ts` — transaction classification and input
    checks
- `src/private/` — the private payment engine and its bridge
- `src/theme/` — light and dark palettes, type styles and the brand mark
- `modules/key-derivation/` — PBKDF2 from the system's own crypto; in JavaScript the
  600,000 rounds take a minute on a phone
- `modules/save-file/` — Android's own dialog to save a backup on the phone
- `android/`, `ios/` — native projects from Expo prebuild
- `docs/` — architecture and backlog

## Validation

```bash
npm install
npm run typecheck
npm run test
npm run audit:dependencies
```

For desktop, test the native commands and run the exported UI in Chromium and
WebKit. Playwright supplies a simulated desktop host for these UI checks.

```bash
npm run desktop:export
cargo test --locked --manifest-path src-tauri/Cargo.toml
npx playwright install chromium webkit
npm run desktop:test
```

On Linux, `scripts/linux-tests/start.sh <wallet binary>` starts the native app on a
virtual screen. It checks that the first page appears, also with a graphics driver
that WebKit cannot open, and that a failed start shows a message. The top of the
script lists the packages it needs. CI runs it on the binary and on the unpacked AppImage.

CI builds packages for each operating system. On a fresh GitHub-hosted Windows
runner, it installs the NSIS package and drives the app through Windows UI
Automation. It checks creation, lock and restart, clipboard, native backup
dialogs, restore and removal. It then imports a public test account and
checks the reviewed transfer against the transaction received by a simulated
node on loopback. These tests take over the keyboard and clipboard and run
only on disposable hosted runners. Validation and releases both call
`.github/workflows/desktop.yml` to build and test the same package formats.

Also check opening links and native dialogs on each target system with a
disposable wallet. Publisher signing for Windows and Developer ID signing
and notarization for macOS are still pending.

CI and release builds fail on an npm advisory of any severity, development
dependencies included.

`src/__tests__/account-setup.test.tsx` walks every way to an account, from the first page to
a payment: new, recovery phrase, private key, backup file, file of one account, no network.
The other two wallets have the same file. Extend all three when the setup changes.

For a live check, set `XIAN_LIVE_SDK_RPC` to a disposable V2 node,
`XIAN_LIVE_SDK_CHAIN_ID` to its expected chain ID and
`XIAN_WALLET_TEST_FUNDING_KEY` to a funded development key, then run
`npm run test:live`. It sends a transfer and reads the recipient's balance after
finalization. For anything visible, also run the app on a device or emulator.

## Releases

`CHANGELOG.md` sets the next version and becomes the release notes. Pushing a
`vX.Y.Z` tag runs the release workflow. It checks that `package.json`,
`app.json` and the native version metadata match the tag. Bump the Android
version code and iOS build number together. Keep the Rust crate version in
`src-tauri/Cargo.toml` and `Cargo.lock` in sync with `package.json`.

Each GitHub release contains five installers and `SHA256SUMS`. The
assembly job checks the signed Android APK, Windows x64 installer,
universal macOS DMG, Linux x64 AppImage and Debian package against the
expected filenames for that version. It writes one checksum per installer.
Only the final tag job can publish. Running the workflow by hand builds
the same `wallet-release` artifact for review without publishing it.

The release workflow keeps the Expo Android export, `app.json`,
`package.json` and `package-lock.json` in a separate `android-export`
Actions artifact for 14 days. Build outputs stay out of Git.

Every APK must be signed with the same release key, or Android refuses it as an
update. The workflow takes the key from the repository secrets
`XIAN_ANDROID_KEYSTORE_BASE64` (the PKCS12 file) and
`XIAN_ANDROID_KEYSTORE_PASSWORD`. Only the `sign` job sees them, and it runs no
dependency code. `scripts/sign-apk.sh` refuses any other certificate.

Build a release locally:

```bash
npx expo run:android --variant release   # Android
npx pod-install ios && npm run ios       # iOS, with Xcode
```

A local Gradle release build is signed when `XIAN_WALLET_UPLOAD_STORE_FILE`,
`XIAN_WALLET_UPLOAD_STORE_PASSWORD`, `XIAN_WALLET_UPLOAD_KEY_ALIAS` and
`XIAN_WALLET_UPLOAD_KEY_PASSWORD` are set, and unsigned otherwise. It never falls
back to the debug keystore.

## Related Docs

- [AGENTS.md](AGENTS.md) — guidance for AI agents and contributors
- [docs/README.md](docs/README.md) — index of internal docs
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — components and runtime flow
- [docs/BACKLOG.md](docs/BACKLOG.md) — open work and follow-ups

## License

MIT, see [LICENSE](LICENSE). The WalletConnect client in the app is under the
WalletConnect Community License: Portions © 2025 Reown, Inc. All Rights Reserved.
The app shows its text under **Settings → WalletConnect license**;
`src/lib/walletconnect-license.ts` holds it, and a test compares it with the
installed version.
