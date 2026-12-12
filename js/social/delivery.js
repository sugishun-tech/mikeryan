import { normalizeRelay } from '../core/utils.js?v=1.3.10';
import { isRelayRefusal } from '../network/relay.js?v=1.3.10';

/** Explicit relay refusals are final for this signed event. Older outbox
 * records have only a reason string, so apply the same policy to them too.
 * Transport timeouts remain uncertain and can be retried manually.
 */
export function isRetryableDelivery(result) {
  if(!result || result.accepted || result.retryable===false || result.ignored===true)return false;
  return result.retryable===true || !isRelayRefusal(result.reason);
}

export function normalizeDelivery(result) {
  const relay = normalizeRelay(result?.relay);
  if (!relay) return null;
  if (result.accepted) return {relay, accepted: true};
  const reason = typeof result.reason === 'string' ? result.reason : '送信結果を確認できません';
  return isRetryableDelivery(result)
    ? {relay, accepted: false, ...(result.retryable===true?{retryable:true}:{}), reason}
    : {relay, accepted: false, ignored: true, retryable: false, reason};
}
