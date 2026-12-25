/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_L1_RPC?: string;
  readonly VITE_L2_RPC?: string;
  readonly VITE_WALLETCONNECT_PROJECT_ID?: string;
  readonly VITE_SITE_URL?: string;
  readonly VITE_REPO_URL?: string;
  readonly VITE_ACCOUNTS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
