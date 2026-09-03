#!/usr/bin/env bash
# Starts the two anvil forks the fork-tier tests expect.
# Requires foundry (https://getfoundry.sh); foundryup installs to ~/.foundry/bin.
# Override RPCs via env: L1_RPC, L2_RPC. Defaults verified reachable 2026-09-03
# (eth.llamarpc.com was returning 521, so it is no longer the default).
set -euo pipefail
export PATH="$PATH:$HOME/.foundry/bin"
command -v anvil >/dev/null || { echo "anvil not found. Install foundry: curl -L https://foundry.paradigm.xyz | bash && foundryup" >&2; exit 1; }
L1_RPC="${L1_RPC:-https://ethereum-rpc.publicnode.com}"
L2_RPC="${L2_RPC:-https://mainnet.optimism.io}"
anvil --fork-url "$L1_RPC" --port 8545 --silent &
anvil --fork-url "$L2_RPC" --port 9545 --silent &
echo "L1 fork :8545  L2 fork :9545  (kill with: pkill anvil)"
wait
