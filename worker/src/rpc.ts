/**
 * A small Stellar RPC client over fetch. The stellar-sdk's `rpc.Server` drags
 * in axios and Node assumptions; Workers only need these few calls. XDR
 * parsing and transaction assembly still come from the SDK.
 */
import { Account, StrKey, Transaction, rpc, xdr } from "@stellar/stellar-sdk";

export type RawEvent = {
  type: string;
  ledger: number;
  ledgerClosedAt: string;
  contractId: string;
  id: string;
  pagingToken?: string;
  topic: string[];
  value: string;
  txHash: string;
};

export type EventsPage = { events: RawEvent[]; latestLedger: number; cursor?: string };

export type EventFilter = { type: "contract"; contractIds?: string[]; topics?: string[][] };

export class Rpc {
  constructor(private readonly url: string) {}

  private async call<T>(method: string, params?: unknown): Promise<T> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!res.ok) throw new Error(`rpc ${method}: HTTP ${res.status}`);
    const body = (await res.json()) as { result?: T; error?: { code: number; message: string } };
    if (body.error) throw new Error(`rpc ${method}: ${body.error.message} (${body.error.code})`);
    return body.result as T;
  }

  getLatestLedger() {
    return this.call<{ sequence: number; closeTime?: string | number }>("getLatestLedger");
  }

  getEvents(req: { startLedger?: number; cursor?: string; filters: EventFilter[]; limit?: number }) {
    const params: Record<string, unknown> = { filters: req.filters, pagination: { limit: req.limit ?? 100 } };
    if (req.cursor) (params.pagination as Record<string, unknown>).cursor = req.cursor;
    else params.startLedger = req.startLedger;
    return this.call<EventsPage>("getEvents", params);
  }

  async getAccount(publicKey: string): Promise<Account> {
    const key = xdr.LedgerKey.account(
      new xdr.LedgerKeyAccount({ accountId: xdr.PublicKey.publicKeyTypeEd25519(StrKey.decodeEd25519PublicKey(publicKey)) })
    );
    const res = await this.call<{ entries: { xdr: string }[] }>("getLedgerEntries", { keys: [key.toXDR("base64")] });
    const entry = res.entries?.[0];
    if (!entry) throw new Error(`account ${publicKey} not found`);
    const data = xdr.LedgerEntryData.fromXDR(entry.xdr, "base64");
    return new Account(publicKey, data.account().seqNum().toString());
  }

  async simulate(tx: Transaction): Promise<rpc.Api.SimulateTransactionResponse> {
    const raw = await this.call<rpc.Api.RawSimulateTransactionResponse>("simulateTransaction", {
      transaction: tx.toXDR(),
    });
    return rpc.parseRawSimulation(raw);
  }

  async prepare(tx: Transaction): Promise<Transaction> {
    const sim = await this.simulate(tx);
    if (rpc.Api.isSimulationError(sim)) throw new SimulationError(sim.error);
    return rpc.assembleTransaction(tx, sim).build();
  }

  send(tx: Transaction) {
    return this.call<{ status: "PENDING" | "DUPLICATE" | "TRY_AGAIN_LATER" | "ERROR"; hash: string; errorResultXdr?: string }>(
      "sendTransaction",
      { transaction: tx.toXDR() }
    );
  }

  getTransaction(hash: string) {
    return this.call<{ status: "NOT_FOUND" | "SUCCESS" | "FAILED"; ledger?: number; resultXdr?: string }>(
      "getTransaction",
      { hash }
    );
  }

  async waitForTransaction(hash: string, attempts = 20, sleepMs = 1500) {
    for (let i = 0; i < attempts; i++) {
      const t = await this.getTransaction(hash);
      if (t.status !== "NOT_FOUND") return t;
      await new Promise((r) => setTimeout(r, sleepMs));
    }
    return { status: "NOT_FOUND" as const };
  }
}

export class SimulationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SimulationError";
  }
}
