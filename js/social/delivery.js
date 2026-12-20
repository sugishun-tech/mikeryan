import { normalizeRelay } from '../core/utils.js?v=1.3.12';
import { isRelayRefusal } from '../network/relay.js?v=1.3.12';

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
  if (!relay || typeof result.accepted !== 'boolean') return null;
  if (result.accepted) return {relay, accepted: true};
  const reason = typeof result.reason === 'string' ? result.reason : '送信結果を確認できません';
  return isRetryableDelivery(result)
    ? {relay, accepted: false, ...(result.retryable===true?{retryable:true}:{}), reason}
    : {relay, accepted: false, ignored: true, retryable: false, reason};
}

export function validDeliveryResults(results) {
  if (!Array.isArray(results) || !results.length) return false;
  const seen = new Set();
  for (const result of results) {
    const relay = normalizeRelay(result?.relay);
    if (!relay || seen.has(relay) || typeof result.accepted !== 'boolean') return false;
    seen.add(relay);
  }
  return true;
}

// A different tab can finish a delivery while Settings is open. Narrow the
// retry to still-pending destinations, never add one the user did not see.
export function retryRelays(results, displayed = results) {
  if (!validDeliveryResults(results) || !validDeliveryResults(displayed))
    throw new Error('送信記録を検証できないため、再送を中止しました');
  const shown = new Set(displayed.filter(isRetryableDelivery).map(r => normalizeRelay(r.relay)));
  const pending = results.filter(isRetryableDelivery).map(r => normalizeRelay(r.relay));
  if (pending.some(relay => !shown.has(relay)))
    throw new Error('再送先のリレーが変わりました。設定画面を開き直して送信先を確認してください');
  return pending;
}
