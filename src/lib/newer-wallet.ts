/** The stored wallet is of a format this app does not know. It is neither read nor replaced. */
export class NewerWalletDataError extends Error {
  constructor() {
    super("Your wallet was saved by a newer version of this app. Update the app to use it. Nothing was changed.");
  }
}
