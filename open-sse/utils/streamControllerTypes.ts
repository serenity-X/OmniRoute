import type { PendingRequestIdentity } from "./pendingRequestCleanup.ts";

/** Callback contracts for the stream controller lifecycle. */
type StreamDisconnectEvent = {
  reason: string;
  duration: number;
};

type StreamErrorEvent = {
  error: unknown;
  message: string;
  statusCode: number;
  duration: number;
};

export type StreamControllerOptions = {
  onDisconnect?: (event: StreamDisconnectEvent) => boolean | void;
  onError?: (event: StreamErrorEvent) => boolean | void;
  provider?: string;
  model?: string;
  connectionId?: string | null;
  pendingRequestId?: PendingRequestIdentity | null;
  /**
   * Once-only release owned by the caller (chatCore's `finalizePendingRow`). When supplied,
   * every pending-row release from this controller goes through it, so a client disconnect
   * and a later escape from the request's catch release the same row at most once.
   */
  finalizePendingRequest?: () => void;
  clientResponseFormat?: string | null;
  clientAbortSignal?: AbortSignal | null;
  allowCompletedToolHandoffGrace?: boolean;
  clientDisconnectGracePeriodMs?: number;
};
