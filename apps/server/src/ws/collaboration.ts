import {
  ProtocolLimits,
  mentionedBotIds,
  nextCollaborationDepth,
  type ActorRef,
  type MessageMention,
} from '@chatao/protocol';

/**
 * In-memory collaboration-chain depth tracker (Phase 3).
 *
 * Depth counting (Protocol v1):
 * - Root human / non-bot message → depth `0`
 * - Each subsequent bot durable message under the same correlationId → +1
 *
 * Advertised on `message.new` as `collaborationDepth` so bots can feed
 * `shouldAutoAct`. Beyond `ProtocolLimits.maxCollaborationChainDepth`,
 * receivers must not auto-act (optional error to the sending bot).
 */
class CollaborationTracker {
  /** correlationId → depth of the tip of the chain */
  private readonly depthByCorrelation = new Map<string, number>();

  getDepth(correlationId: string): number | undefined {
    return this.depthByCorrelation.get(correlationId);
  }

  /**
   * Record an accepted durable message and return the depth to advertise on
   * `message.new` (for receivers deciding auto-act).
   */
  recordAccepted(opts: {
    correlationId: string;
    sender: ActorRef;
  }): number {
    const previous = this.depthByCorrelation.get(opts.correlationId);
    const depth = nextCollaborationDepth({
      senderKind: opts.sender.kind,
      ...(previous !== undefined ? { previousDepth: previous } : {}),
    });
    this.depthByCorrelation.set(opts.correlationId, depth);
    return depth;
  }

  /**
   * Whether accepting this bot message would leave mentioned bots unable to
   * auto-act (depth already at/over the cap after this hop).
   */
  wouldExceedChainForMentions(opts: {
    correlationId: string;
    sender: ActorRef;
    mentions?: readonly MessageMention[];
  }): { exceed: boolean; depth: number } {
    const previous = this.depthByCorrelation.get(opts.correlationId);
    const depth = nextCollaborationDepth({
      senderKind: opts.sender.kind,
      ...(previous !== undefined ? { previousDepth: previous } : {}),
    });
    const botMentions = mentionedBotIds(opts.mentions).filter((id) => id !== opts.sender.id);
    const exceed =
      opts.sender.kind === 'bot' &&
      botMentions.length > 0 &&
      depth >= ProtocolLimits.maxCollaborationChainDepth;
    return { exceed, depth };
  }
}

export const collaboration = new CollaborationTracker();
