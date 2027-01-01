# Architecture

The phone and desktop wallet share screens, account handling, transaction review,
on-device signing and WalletConnect policy. Expo runs the app on Android and iOS.
Tauri 2 loads the React Native Web export in the system webview on Windows,
macOS and Linux.

## Components

- `App.tsx`, `index.ts`: Expo entrypoint and root component.
- `src/navigation/`: stack and tab navigators.
- `src/screens/`: product screens for setup, lock/unlock, balances, send,
  trade, activity, networks, settings, names, private payments, advanced
  transactions, and apps.
- `src/lib/wallet-controller.ts`: wallet state machine for accounts, locking,
  unlocking, network switching, balances, and submissions.
- `src/lib/wallet-context.tsx`: React context wrapper around the controller.
- `src/lib/storage.ts`, `src/lib/preferences.ts`: local persistence helpers.
- `src/lib/rpc-client.ts`: wallet wrapper around `@xian-tech/client`.
- `src/lib/network-client.ts`: immutable per-network client ownership shared by
  screens and WalletConnect, preserving the SDK's automatic nonce lifecycle.
- `src/lib/transaction-review.ts`: reviewed account/network binding and stale
  simulation rejection before loading signing material.
- `src/lib/walletconnect.ts`, `src/lib/walletconnect-policy.ts`,
  `src/lib/signing-policy.ts`: dapp sessions, the namespace scope shown at approval,
  live request authorization, and request-approval policy.
- `src/lib/wallet-backup.ts`: encrypted backup import/export validation.
- `src/lib/biometrics.ts`: biometric unlock support with password fallback.
- `src/theme/`: design tokens and shared styling primitives.

## Runtime Flow

```mermaid
flowchart LR
  User["Wallet user"] --> Screens["React Native screens"]
  Screens --> Controller["Wallet controller"]
  Controller --> Storage["Wallet state"]
  Storage --> Mobile["Phone · AsyncStorage"]
  Storage --> Desktop["Desktop · Rust file storage"]
  Controller --> Session["Session key"]
  Session --> SecureStore["Phone · SecureStore"]
  Session --> Memory["Desktop · memory only"]
  Controller --> Client["@xian-tech/client"]
  Client --> Node["Xian RPC node"]
  Dapp["WalletConnect dapp"] --> WC["WalletConnect session"]
  WC --> Controller
```

## Dependency Direction

- SDK wire formats and RPC behavior come from the sibling `xian-js` workspace.
- Metro selects the desktop adapters in `src/desktop/` and `.web.*` modules for
  the web export. Phone builds keep their Expo modules.
- Signing policy is enforced before any dapp or screen request reaches the
  transaction submission path.
- The controller encrypts private keys and phrases on both platforms. On phones,
  SecureStore holds a device-bound v2 session record. On desktop, the webview
  keeps the session key in memory and the Rust host persists wallet state.
  Signing runs in the shared TypeScript code, so the webview is part of the
  wallet's trust boundary. Open external sites in the system browser.
- A process holds an exclusive file lock for as long as it owns the vault.
  Windows and macOS use Tauri's single-instance plugin to notify the first
  window. Linux forwards launch requests through a Unix datagram socket in
  the private wallet directory. The plugin's Linux dependency on zbus 5
  still appears in the shared Cargo lockfile. CI checks the resolved tree on
  each target to keep it out of the application (RUSTSEC-2026-0724).
- The desktop export applies the webview content security policy in the
  document head. The private payment engine runs in a sandboxed frame with
  its own network restrictions. Use `npm run desktop:export` when testing a
  local build so it includes the private engine script hash.
- WalletConnect proposals must ask for supported Xian permissions on the active
  chain. When a proposal requires permissions, only those are granted. When it
  requires none, as sent by current WalletConnect SDKs, the wallet reads its
  optional ones and grants the part it supports. Queued or automatic requests
  are reauthorized against the live method, chain, and account before signing
  or submission. Before signing, read the current chain from the node with
  a fresh client and compare it with the explicitly configured chain.
- The site payment journal serializes durable read, reservation and outcome
  updates for the pair of session topic and request ID. The wallet verifies
  the saved hash before allowing broadcast. Prepared records (including
  legacy hash pairs) block replay without asserting that submission succeeded.
  New records remain for at least seven days and through the request expiry.
  A failed preflight leaves the request open for manual retry. Other wallet
  operations have no dependency on this journal.
- Keep the simulation's fee policy with the review. The SDK verifies fee
  fields and supplies a fallback reader for older nodes. Compute fees from
  integer chi with exact decimal amounts. Admission reserves the supplied
  budget rounded up, while the simulator reports the execution fee rounded
  down. Private XIAN uses its stronger paid-only policy checks.

## Boundaries

- This repo does not own the browser wallet engine. Any shared wallet-core
  extraction should be designed in the SDK or a dedicated shared package before
  mobile consumes it.
- Build artifacts in `dist/`, Android, and iOS outputs are local or CI outputs,
  not product state.
- Local RPC defaults are for development. Device testing often requires
  emulator or LAN host addresses instead of `127.0.0.1`.

## Validation

```bash
npm install
npm run typecheck
npm run test
```

See the [desktop validation steps](../README.md#validation) for Rust tests and
the exported web UI.
