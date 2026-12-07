/**
 * CAP-84 muxed contract addresses (`W…`) with stellar-sdk 16.4, which can
 * decode the XDR arm but whose `Address` helpers throw on it. So we build the
 * XDR and the strkey by hand. Replace with `Address.muxedContract()` and
 * `StrKey.encodeMuxedContract()` once the kit moves to stellar-sdk 17.3+.
 */
import { StrKey, xdr } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";

const STRKEY_MUXED_CONTRACT_VERSION = 22 << 3; // 0xb0, prefix letter W
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16xmodem(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function base32Encode(bytes: Uint8Array): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(s: string): Uint8Array {
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of s) {
    const v = BASE32.indexOf(ch);
    if (v < 0) throw new Error(`bad base32 char ${ch}`);
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

function u64be(id: bigint): Uint8Array {
  if (id < 0n || id > 0xffffffffffffffffn) throw new Error("id out of u64 range");
  const b = new Uint8Array(8);
  let v = id;
  for (let i = 7; i >= 0; i--) {
    b[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return b;
}

/** `W…` strkey for `contractId` (a `C…` address) plus `id`. */
export function encodeMuxedContract(contractId: string, id: bigint): string {
  const raw = new Uint8Array(StrKey.decodeContract(contractId));
  const body = new Uint8Array(1 + 32 + 8);
  body[0] = STRKEY_MUXED_CONTRACT_VERSION;
  body.set(raw, 1);
  body.set(u64be(id), 33);
  const crc = crc16xmodem(body);
  const full = new Uint8Array(body.length + 2);
  full.set(body);
  full[body.length] = crc & 0xff;
  full[body.length + 1] = (crc >> 8) & 0xff;
  return base32Encode(full);
}

/** Split a `W…` strkey into its `C…` address and id. */
export function decodeMuxedContract(w: string): { contractId: string; id: bigint } {
  const raw = base32Decode(w);
  if (raw.length !== 43 || raw[0] !== STRKEY_MUXED_CONTRACT_VERSION) {
    throw new Error("not a muxed contract strkey");
  }
  const body = raw.subarray(0, 41);
  const crc = crc16xmodem(body);
  if (raw[41] !== (crc & 0xff) || raw[42] !== ((crc >> 8) & 0xff)) {
    throw new Error("bad checksum");
  }
  let id = 0n;
  for (let i = 33; i < 41; i++) id = (id << 8n) | BigInt(raw[i]);
  return { contractId: StrKey.encodeContract(Buffer.from(raw.subarray(1, 33))), id };
}

/** The XDR `ScAddress` for a muxed contract, for use in invocation args. */
export function muxedContractScAddress(contractId: string, id: bigint): xdr.ScAddress {
  const raw = StrKey.decodeContract(contractId);
  return xdr.ScAddress.scAddressTypeMuxedContract(
    new xdr.MuxedContract({
      id: xdr.Uint64.fromString(id.toString()),
      contractId: raw,
    })
  );
}
