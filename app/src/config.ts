/**
 * Testnet configuration for the slice. Every address here is public.
 * Smart Account Kit testnet deployments: smart-account-kit/docs/deployments-*.md
 */
export const NETWORK = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  explorerTx: (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  explorerContract: (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`,
};

export const KIT = {
  // stellar-accounts v0.8.0 smart account build
  accountWasmHash: "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  webauthnVerifierAddress: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
  // Fee sponsoring via OpenZeppelin Relayer Channels, proxied on the SDF Ecosystem account.
  // Built for the web, the register is at the same address under /api (one Worker serves both).
  relayerUrl: import.meta.env.VITE_SPONSOR_URL ?? (import.meta.env.DEV ? "http://127.0.0.1:8788" : `${location.origin}/api`),
};

/** Native XLM Stellar Asset Contract on testnet. */
export const NATIVE_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

/** The Town Hall contract (one-day cycles, testnet). `VITE_TOWN_HALL` overrides it, for the fast test town. */
export const TOWN_HALL = import.meta.env.VITE_TOWN_HALL ?? "CBWTXPFLL2EBO6JVONLAPJXXSUZDMLUFTS3IBRUOB2AEQ6HTTKMQ6LS7";

export const STROOPS_PER_XLM = 10_000_000n;

/** The intro film and the tutorial videos. Off for now, pending a review of the narration: the intro is skipped and every tutorial page shows as text. */
export const VIDEOS_ON = false;
