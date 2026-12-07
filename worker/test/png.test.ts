/** Measuring what PixelLab drew, on two real sprites: the green blob that prompted the check, and a good one. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { measurePng, tooSmall } from "../src/png";

const BLOB = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAABFElEQVR4nGNgGAWjYBSMglEwCkbBKBgFSEDZS/L/3eu3/1sHGfwHsZH5DDQCjMiWg2h3CW+GjbeXMsiayzN8ePWDwYnFhWH9pTVgNc/PfGCkiQOUvST/i5jxMTB+YWR4eOAFA5cYJwOM/2TbSwYZL3GG/zz/GZ6uesXw5Np7qjqCCUT8+PwBzAFZcmvXHQZRLX44//qR29S0D7sDQODNqU8MH+/9ZCgvqWB4fPIhWAzGB4WKpJ4tw18u6icFRhAhbcv5/993dgZ+LQEGGVMJFAWf375neLTlJQMT508GkBpqpwNGGEPSROA/KO6/vfqOogBZjBaJkAnGABmObjkyoIXlIIDTUBktQXiEUzvlj4JRMKgAAM3OcQ+AO6R5AAAAAElFTkSuQmCC";
const GOOD = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAACNUlEQVR4nGNgGAUUAGVxpf/hzmH/B8xyy/bK/2fevv4PYpNrDhO5losVhMP5K6+dBIvRzQHYgAifKANdHKCM5vuzrB/AOOnsErJCgYmBDPBv3j4MsedlSxjoGgWvJqyEs/cFVjNcv32drGhgIsfyN59egy0DOQJkuaaqJjnGkO8AEahPQTTMcnIdwURuCFALMJGjCeRzZEeA4p+uDkB2BMhyUPCT6wgmBgoA3dOAMrSgAfkcVxSQWhgxEavQXNX8v4mOCdznyHke5nsFOXmG0tQisFqqOUBZXAle2z149BBFDpYGYAAmnxgei6KPIgdUOEigWIiNDXMEKAT2Hz/E8OINRO7ovkAGihyQb6zzv+PACzgfFgXo5cCZK2cYFq9fDGY7WtrBxa2d1jO8ezYDbyiw4JPUUeFj2PLkG9hikCWeqh7w+JYQEWXont0HZoPiHRmAHBMbGAumL7TvYiDLAcpo8QdyBMyXXbV9DK9fPMGwGOYgkDwIiOzdwcAgzwU26+7Le4wkh4BvnSVDx4H1YN+DHACzsKwZ1WIYgFkMApevnAfTBlE2DAzdx3DawYhLAuRqHxkuMBsUDcjZDpQGkH0PSngwR4IAKJq2793BsP1gIsOFZUcYUruPMeAKAUY8AYDiiPrNOQymhl1wOZhlMAth0QMCp8+XweM+ddUFnJYTdADMEejZMbg/DsUx6JbCLAYBfJYT5QB0h8AcoyyGcBC6pcRYTLIDkAGuEo5YS0fBKGBAAgCuPvdZBNPVVAAAAABJRU5ErkJggg==";
const bytes = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));

test("a sprite that came back as a tiny blob measures as too small", async () => {
  const d = await measurePng(bytes(BLOB));
  assert.deepEqual(d, { width: 32, height: 32, drawnW: 11, drawnH: 9, opaque: 79 });
  assert.equal(tooSmall(d), true);
});

test("a properly drawn sprite is kept", async () => {
  const d = await measurePng(bytes(GOOD));
  assert.deepEqual(d, { width: 32, height: 32, drawnW: 20, drawnH: 26, opaque: 292 });
  assert.equal(tooSmall(d), false);
});

test("something that is not a picture is left alone", async () => {
  assert.equal(await measurePng(new Uint8Array([1, 2, 3])), null);
  assert.equal(tooSmall(null), false);
});
