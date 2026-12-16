import { saveId, saveNumber, saveRecord } from '../island-save';
import type { PuzzleCtx } from '../puzzle-api';
import type { CutterChainState } from './mechanics';

export function savedPots(value: unknown, count: number): Array<string | null> {
  if (!Array.isArray(value) || value.length !== count) throw new Error('Invalid saved receivers');
  const pots = value.map((id) => id === null ? null : saveId(id));
  if (new Set(pots.filter(Boolean)).size !== pots.filter(Boolean).length) throw new Error('Duplicate saved receiver item');
  return pots;
}

export function savedFlag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Invalid saved progression flag');
  return value;
}

/** A cut already completed survives; an in-progress cut is retried from the same stage. */
export function savedChain(value: unknown): CutterChainState {
  const chain = saveRecord(value);
  const stage = saveNumber(chain.stage, 0, 5);
  if (!Number.isInteger(stage)) throw new Error('Invalid saved cutter stage');
  return { stage, itemId: null, millStart: null, arrows: Array.from({ length: 5 }, (_, k) => k < stage) };
}

export function persistChain(chain: CutterChainState) { return { stage: chain.stage }; }

/** A damaged receiver/key reference must not silently turn a load into a progression soft-lock. */
export function validateProgressItems(
  ctx: PuzzleCtx, pots: Array<string | null>, socketPrefix: string, color: string,
  owner: string, chain: CutterChainState, keyRequired: boolean,
): void {
  pots.forEach((id, k) => {
    if (!id) return;
    const item = ctx.getItem(id);
    if (!item || item.kind !== 'gourd' || item.color !== color || item.socket !== `${socketPrefix}:${k}`)
      throw new Error('Invalid saved receiver item');
  });
  for (const item of ctx.items()) {
    if (item.socket?.startsWith(`${socketPrefix}:`) && !pots.includes(item.id))
      throw new Error('Unreferenced saved receiver item');
  }
  if (keyRequired) {
    const keys = ctx.items().filter((item) => item.owner === owner && (item.kind === 'keyBlank' || item.kind === 'key'));
    if (keys.length !== 1 || keys[0].cutStage !== chain.stage || keys[0].kind !== (chain.stage === 5 ? 'key' : 'keyBlank'))
      throw new Error('Invalid saved progression key');
  }
}
