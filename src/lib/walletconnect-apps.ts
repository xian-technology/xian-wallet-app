import type { AppConnection } from "@xian-tech/client";

import type { WalletConnectSessionSummary } from "./walletconnect";

/** A WalletConnect session as the Apps page knows it. */
export interface SessionConnection extends AppConnection {
  /** Whose rules are its own. */
  origin: string;
  connectedAt?: number;
}

/** The connections, the newest first. */
export function sessionConnections(sessions: WalletConnectSessionSummary[]): SessionConnection[] {
  return sessions
    .map(({ topic, name, url, icon, connectedAt }) => ({ id: topic, origin: `wc:${topic}`, name, url, icon, connectedAt }))
    .sort((left, right) => (right.connectedAt ?? 0) - (left.connectedAt ?? 0));
}
