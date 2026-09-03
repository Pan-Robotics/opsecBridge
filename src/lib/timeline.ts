/**
 * Withdrawal status -> six-step timeline for the Track screen. Pure; unit-tested.
 * initiated -> provable -> proved -> challenge window -> finalizable -> finalized
 */
import type { WithdrawalStage, WithdrawalStatus } from "./withdrawals.js";
import { formatDuration } from "./format.js";

export type TimelineStepId = "initiated" | "provable" | "proved" | "challenge" | "finalizable" | "finalized";
export type StepState = "done" | "active" | "pending";

export interface TimelineStep {
  id: TimelineStepId;
  label: string;
  state: StepState;
  /** One line of context for the active step. */
  detail?: string;
}

const ORDER: { id: TimelineStepId; label: string }[] = [
  { id: "initiated", label: "Initiated on OP Mainnet" },
  { id: "provable", label: "State root published on Ethereum" },
  { id: "proved", label: "Proof submitted on Ethereum" },
  { id: "challenge", label: "Challenge window (7 days)" },
  { id: "finalizable", label: "Ready to finalize" },
  { id: "finalized", label: "Tokens released on Ethereum" },
];

/** Index of the step that is active for a stage; 6 means everything is done. */
function activeIndex(stage: WithdrawalStage): number {
  switch (stage) {
    case "waiting-to-prove":
      return 1;
    case "ready-to-prove":
      return 2;
    case "waiting-to-finalize":
      return 3;
    case "ready-to-finalize":
      return 4;
    case "finalized":
      return 6;
  }
}

export function buildTimeline(status: Pick<WithdrawalStatus, "stage" | "secondsRemaining">): TimelineStep[] {
  const active = activeIndex(status.stage);
  return ORDER.map((step, i) => {
    const state: StepState = i < active ? "done" : i === active ? "active" : "pending";
    const out: TimelineStep = { id: step.id, label: step.label, state };
    if (state === "active") out.detail = activeDetail(status);
    return out;
  });
}

function activeDetail(status: Pick<WithdrawalStatus, "stage" | "secondsRemaining">): string {
  const eta = status.secondsRemaining !== undefined ? formatDuration(status.secondsRemaining) : undefined;
  switch (status.stage) {
    case "waiting-to-prove":
      return eta ? `About ${eta} until a dispute game covers this block. Nothing to do yet.` : "Waiting for a dispute game to cover this block. Nothing to do yet.";
    case "ready-to-prove":
      return "Submit the proof on Ethereum. Any funded wallet can pay for it.";
    case "waiting-to-finalize":
      return eta ? `${eta} remaining. Nothing to do until it elapses.` : "Waiting out the challenge window. Nothing to do yet.";
    case "ready-to-finalize":
      return "Finalize on Ethereum to release the tokens to the recipient.";
    case "finalized":
      return "";
  }
}

/** Short badge text per stage. */
export const STAGE_LABEL: Record<WithdrawalStage, string> = {
  "waiting-to-prove": "Waiting to prove",
  "ready-to-prove": "Ready to prove",
  "waiting-to-finalize": "Challenge window",
  "ready-to-finalize": "Ready to finalize",
  finalized: "Finalized",
};
