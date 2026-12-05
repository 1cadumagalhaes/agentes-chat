import { expect, test } from "bun:test";
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  createLocalKeyWrapper,
  credentialFingerprint,
  deriveScopedKey,
  deriveSecret,
  ed25519FromSeed,
  ed25519Jwk,
  jwkThumbprint,
  openSecret,
  operatorInputDigest,
  SealedValueError,
  sealSecret,
  sha256,
  signJwtEdDsa,
} from "../src";
import { SECRET } from "./fixtures";

test("AES-GCM round-trips and authenticates the associated data", () => {
  const key = randomBytes(32);
  const sealed = aesGcmEncrypt(key, Buffer.from("hello"), "org-a");
  expect(sealed.startsWith("v1.")).toBe(true);
  expect(aesGcmDecrypt(key, sealed, "org-a").toString()).toBe("hello");
  expect(() => aesGcmDecrypt(key, sealed, "org-b")).toThrow();
  const [v, iv, ct = "", tag] = sealed.split(".");
  // One bit flipped in the bytes: rewriting the text's last characters leaves them unchanged about once in 1,000 runs.
  const bytes = Buffer.from(ct, "base64url");
  bytes.writeUInt8(bytes.readUInt8(0) ^ 1, 0);
  const tampered = [v, iv, bytes.toString("base64url"), tag].join(".");
  expect(() => aesGcmDecrypt(key, tampered, "org-a")).toThrow();
});

test("envelope encryption: random data key per secret, wrapped by the KEK", async () => {
  const wrapper = createLocalKeyWrapper(SECRET);
  const a = await sealSecret(wrapper, "sk-ant-secret", "aad");
  const b = await sealSecret(wrapper, "sk-ant-secret", "aad");
  expect(a.kekId).toBe("local:v1");
  expect(a.ciphertext).not.toBe(b.ciphertext);
  expect(a.wrappedDataKey).not.toBe(b.wrappedDataKey);
  expect(a.ciphertext).not.toContain("sk-ant");
  expect(await openSecret([wrapper], a, "aad")).toBe("sk-ant-secret");
});

test("opening fails with another master secret, another owner, or an unknown KEK", async () => {
  const wrapper = createLocalKeyWrapper(SECRET);
  const sealed = await sealSecret(wrapper, "sk", "org-a|cred-1");
  // Another key or owner can never open it (`SealedValueError`); a wrapper this process lacks is no such proof.
  await expect(
    openSecret([createLocalKeyWrapper("another-secret".padEnd(48, "y"))], sealed, "org-a|cred-1"),
  ).rejects.toBeInstanceOf(SealedValueError);
  await expect(openSecret([wrapper], sealed, "org-b|cred-1")).rejects.toBeInstanceOf(SealedValueError);
  const unknown = await openSecret([wrapper], { ...sealed, kekId: "kms:v9" }, "org-a|cred-1").catch((e) => e);
  expect(String(unknown)).toContain("no key wrapper");
  expect(unknown).not.toBeInstanceOf(SealedValueError);
});

test("KEK rotation: old secrets open with a legacy wrapper", async () => {
  const old = { ...createLocalKeyWrapper("old-secret".padEnd(48, "z")), id: "local:v0" };
  const sealed = await sealSecret(old, "sk-old", "aad");
  expect(await openSecret([createLocalKeyWrapper(SECRET), old], sealed, "aad")).toBe("sk-old");
});

test("derived secrets differ per purpose and are stable", () => {
  expect(deriveSecret(SECRET, "sessions")).toBe(deriveSecret(SECRET, "sessions"));
  expect(deriveSecret(SECRET, "sessions")).not.toBe(deriveSecret(SECRET, "provider-credentials-kek"));
  expect(sha256("x")).toHaveLength(64);
});

test("an input's digest is the same for one workspace and one hash, and another for any other", () => {
  const [orgA, orgB] = ["0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a", "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b"];
  const hash = sha256("an input");
  const digest = operatorInputDigest(SECRET, orgA, hash);
  expect(digest).toMatch(/^[0-9a-f]{16}$/);
  expect(operatorInputDigest(SECRET, orgA, hash)).toBe(digest);
  expect(operatorInputDigest(SECRET, orgB, hash)).not.toBe(digest);
  expect(operatorInputDigest(SECRET, orgA, sha256("another input"))).not.toBe(digest);
  expect(operatorInputDigest("another-secret".padEnd(48, "y"), orgA, hash)).not.toBe(digest);
  // Keyed: nobody without the server's secret makes it from the hash.
  expect(hash).not.toContain(digest);
});

/** ADR 0276 §6.6: an extension's identity key is derived per workspace, package and version, never stored. */
test("a scoped key differs per scope and per purpose, and is stable", () => {
  const key = deriveScopedKey(SECRET, "extension-identity", "org-a/acme.crm/1");
  expect(key).toHaveLength(32);
  expect(deriveScopedKey(SECRET, "extension-identity", "org-a/acme.crm/1").equals(key)).toBe(true);
  for (const other of [
    deriveScopedKey(SECRET, "extension-identity", "org-b/acme.crm/1"),
    deriveScopedKey(SECRET, "extension-identity", "org-a/acme.other/1"),
    deriveScopedKey(SECRET, "extension-identity", "org-a/acme.crm/2"),
    deriveScopedKey(SECRET, "extension-credential", "org-a/acme.crm/1"),
    deriveScopedKey("another-secret".padEnd(48, "y"), "extension-identity", "org-a/acme.crm/1"),
  ])
    expect(other.equals(key)).toBe(false);
  // Not the purpose's unscoped key either.
  expect(key.toString("hex")).not.toBe(deriveSecret(SECRET, "extension-identity"));
});

test("an Ed25519 key from a seed is deterministic, and its statement verifies with stock node:crypto", () => {
  const seed = deriveScopedKey(SECRET, "extension-identity", "org-a/acme.crm/1");
  const a = ed25519FromSeed(seed);
  const b = ed25519FromSeed(Buffer.from(seed));
  const jwk = ed25519Jwk(a.publicKey);
  expect(jwk).toEqual(ed25519Jwk(b.publicKey));
  expect(jwk.kty).toBe("OKP");
  expect(jwk.crv).toBe("Ed25519");
  expect(Buffer.from(jwk.x, "base64url")).toHaveLength(32);
  expect(() => ed25519FromSeed(seed.subarray(0, 31))).toThrow();

  const jws = signJwtEdDsa({ typ: "agentes-identity+jwt", kid: "k1", alg: "none" }, { sub: "p1", n: 1 }, a.privateKey);
  const [header, claims, signature] = jws.split(".");
  if (!header || !claims || !signature) throw new Error("not a compact JWS");
  // `alg` is ours to set: a header can't turn the signature off.
  expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({
    typ: "agentes-identity+jwt",
    kid: "k1",
    alg: "EdDSA",
  });
  expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({ sub: "p1", n: 1 });
  // A vendor holds only the published JWK.
  const published = createPublicKey({ key: jwk, format: "jwk" });
  const signed = Buffer.from(`${header}.${claims}`);
  expect(verify(null, signed, published, Buffer.from(signature, "base64url"))).toBe(true);
  expect(verify(null, Buffer.from(`${header}.${claims}x`), published, Buffer.from(signature, "base64url"))).toBe(false);
  // Ed25519 is deterministic: the same input signs the same.
  expect(signJwtEdDsa({ typ: "agentes-identity+jwt", kid: "k1" }, { sub: "p1", n: 1 }, b.privateKey)).toBe(jws);
  // Another workspace's key doesn't verify it.
  const other = ed25519FromSeed(deriveScopedKey(SECRET, "extension-identity", "org-b/acme.crm/1"));
  expect(verify(null, signed, other.publicKey, Buffer.from(signature, "base64url"))).toBe(false);
});

test("the JWK thumbprint is RFC 7638's", () => {
  // RFC 8037 appendix A.3: the thumbprint of its Ed25519 example key.
  const jwk = { kty: "OKP" as const, crv: "Ed25519", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" };
  expect(jwkThumbprint(jwk)).toBe("kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k");
  // The members in lexicographic order, no spaces, whatever order the JWK came in.
  const canonical = '{"crv":"Ed25519","kty":"OKP","x":"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"}';
  expect(jwkThumbprint(jwk)).toBe(createHash("sha256").update(canonical).digest("base64url"));
});

test("a credential's fingerprint is 16 keyed bytes: stable per value, another for any other value or secret", () => {
  const fp = credentialFingerprint(SECRET, "ghp_example_value");
  expect(Buffer.from(fp, "base64url")).toHaveLength(16);
  expect(credentialFingerprint(SECRET, "ghp_example_value")).toBe(fp);
  expect(credentialFingerprint(SECRET, "ghp_example_valuf")).not.toBe(fp);
  expect(credentialFingerprint("another-secret".padEnd(48, "y"), "ghp_example_value")).not.toBe(fp);
  // Keyed: a plain hash of the value doesn't give it.
  expect(createHash("sha256").update("ghp_example_value").digest("base64url")).not.toContain(fp);
});
