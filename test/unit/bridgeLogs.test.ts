import { describe, it, expect } from "vitest";
import { encodeAbiParameters, encodeEventTopics, type Hex } from "viem";
import { parseBridgeTransfer, L2_STANDARD_BRIDGE_ABI } from "../../src/lib/withdrawals.js";
import { ARROW_L1, ARROW_L2, ARROW_HOLDER, L2_STANDARD_BRIDGE, FINALIZED_WITHDRAWAL } from "../fixtures.js";

const to = "0x89e51fA8CA5D66cd220bAed62ED01e8951aa7c40" as const;
const amount = 123n;
const base = { transactionHash: FINALIZED_WITHDRAWAL.l2TxHash, blockNumber: 1n };

/** Build the two bridge logs exactly as L2StandardBridge emits them (indexed tokens + from, data holds to/amount/bytes). */
function withdrawalInitiated() {
  return {
    ...base,
    address: L2_STANDARD_BRIDGE,
    topics: encodeEventTopics({ abi: L2_STANDARD_BRIDGE_ABI, eventName: "WithdrawalInitiated", args: { _l1Token: ARROW_L1, _l2Token: ARROW_L2, _from: ARROW_HOLDER } }) as [Hex, ...Hex[]],
    data: encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bytes" }], [to, amount, "0x"]),
  };
}
function erc20BridgeInitiated(address = L2_STANDARD_BRIDGE) {
  return {
    ...base,
    address,
    topics: encodeEventTopics({ abi: L2_STANDARD_BRIDGE_ABI, eventName: "ERC20BridgeInitiated", args: { localToken: ARROW_L2, remoteToken: ARROW_L1, from: ARROW_HOLDER } }) as [Hex, ...Hex[]],
    data: encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bytes" }], [to, amount, "0x"]),
  };
}
const transferLog = {
  ...base,
  address: ARROW_L2,
  topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", `0x${"00".repeat(12)}${ARROW_HOLDER.slice(2)}`, `0x${"00".repeat(32)}`] as [Hex, ...Hex[]],
  data: encodeAbiParameters([{ type: "uint256" }], [amount]),
};

describe("parseBridgeTransfer", () => {
  it("skips the legacy WithdrawalInitiated log and decodes ERC20BridgeInitiated", () => {
    const t = parseBridgeTransfer([transferLog, withdrawalInitiated(), erc20BridgeInitiated()]);
    expect(t).toEqual({ l2Token: ARROW_L2, l1Token: ARROW_L1, from: ARROW_HOLDER, to, amount });
  });
  it("returns undefined when only the legacy event is present or the emitter is not the bridge", () => {
    expect(parseBridgeTransfer([transferLog, withdrawalInitiated()])).toBeUndefined();
    expect(parseBridgeTransfer([erc20BridgeInitiated(ARROW_L2)])).toBeUndefined();
    expect(parseBridgeTransfer([])).toBeUndefined();
  });
});
