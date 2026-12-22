// The workers. A browser starts one from an address and says little when that doesn't come, and what was sent
// to it by then is lost. So each says when it's up, and one that isn't is started again with what it missed.
import { pauseBefore, sleep, waitFor } from "./again";
import type { FromWorker, ToWorker } from "./worker";

interface Hand {
  worker: Worker;
  up: boolean;
  tries: number;
  /** What it was sent before it was up. */
  sent: { message: ToWorker; move?: Transferable[] }[];
  here?: () => void;
}

export class Crew {
  private readonly hands: Hand[];
  onmessage?: (m: FromWorker) => void;

  constructor(readonly size: number, private readonly address: string) {
    this.hands = Array.from({ length: size }, () => {
      const hand: Hand = { worker: new Worker(address), up: false, tries: 0, sent: [] };
      this.listen(hand);
      return hand;
    });
  }

  /** Sends a message to one of them. */
  post(i: number, message: ToWorker, move?: Transferable[]) {
    const hand = this.hands[i];
    if (!hand.up) {
      hand.sent.push({ message, move });
      // What's given away can only be given once, so that waits until there's someone to take it.
      if (move) return;
    }
    hand.worker.postMessage(message, move ?? []);
  }

  private listen(hand: Hand) {
    const { worker } = hand;
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (!data.up) {
        this.onmessage?.(data);
        return;
      }
      hand.up = true;
      hand.here?.();
      for (const { message, move } of hand.sent) if (move) worker.postMessage(message, move);
      hand.sent.length = 0;
    };
    worker.onerror = () => {
      // Once it's up, an error is a mistake in it, and the browser has said so.
      if (hand.up) return;
      worker.terminate();
      hand.here ??= waitFor();
      void sleep(pauseBefore(++hand.tries)).then(() => {
        hand.worker = new Worker(this.address);
        this.listen(hand);
        for (const { message, move } of hand.sent) if (!move) hand.worker.postMessage(message);
      });
    };
  }
}
