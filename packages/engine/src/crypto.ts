import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  type KeyObject,
  randomBytes,
  sign,
  timingSafeEqual,
} from "node:crypto";
import type { KeyWrapper } from "@agenteschat/adapters";

/**
 * Purposes for keys derived from AGENTES_SECRET (docs/adr/0004-configuration.md).
 * Each purpose gets an independent key, so a key leaked for one use cannot
 * decrypt another. Never rename an existing purpose: data protected with it
 * would become unreadable.
 */
export type KeyPurpose =
  | "sessions"
  | "provider-credentials-kek"
  | "git-proxy"
  | "invite-links"
  | "invitations"
  | "invitation-mail"
  | "routine-hooks"
  | "human-pass"
  | "github-app-manifest"
  | "github-account-link"
  | "operator-input-digest"
  | "connector-media"
  | "extension-identity"
  | "extension-credential";

function deriveKey(masterSecret: string, purpose: KeyPurpose): Buffer {
  return Buffer.from(hkdfSync("sha256", masterSecret, "agentes.chat", `agentes.chat/${purpose}/v1`, 32));
}

/**
 * A key for one purpose and one scope (ADR 0276 §6.6): HKDF-SHA256 as `deriveKey`, with the scope in the info, so
 * each scope (`<orgId>/<packageId>/<keyVersion>` for an extension's identity key) gets a key no other scope's opens or
 * predicts, and the same one on every replica with nothing stored.
 */
export function deriveScopedKey(masterSecret: string, purpose: KeyPurpose, scope: string): Buffer {
  return Buffer.from(hkdfSync("sha256", masterSecret, "agentes.chat", `agentes.chat/${purpose}/v1/${scope}`, 32));
}

/** A purpose-specific secret (hex) for libraries that take a string secret, e.g. Better Auth. */
export function deriveSecret(masterSecret: string, purpose: KeyPurpose): string {
  return deriveKey(masterSecret, purpose).toString("hex");
}

/**
 * AES-256-GCM with associated data. Format: `v1.<iv>.<ciphertext>.<tag>`,
 * base64url parts. The version prefix lets us change the scheme later.
 * `aad` is authenticated but not stored: decrypting with a different `aad`
 * (e.g. another org's id) fails.
 */
export function aesGcmEncrypt(key: Uint8Array, plaintext: Uint8Array, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return ["v1", iv, ciphertext, cipher.getAuthTag()]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

/**
 * A sealed value this key can never open: sealed with another key (another AGENTES_SECRET), for another
 * owner (`aad`), or damaged. Unlike a key service that doesn't answer, trying again won't change it.
 */
export class SealedValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SealedValueError";
  }
}

export function aesGcmDecrypt(key: Uint8Array, encrypted: string, aad: string): Buffer {
  const [version, iv, ciphertext, tag] = encrypted.split(".");
  if (version !== "v1" || !iv || ciphertext === undefined || !tag)
    throw new SealedValueError("unsupported encrypted value");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]);
  } catch (error) {
    // Only local computation here: a wrong key, `aad` or tag, never a passing failure.
    throw new SealedValueError(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Self-host key-encryption key: derived from AGENTES_SECRET. Cloud replaces it
 * with a KMS-backed `KeyWrapper` through a module.
 */
export function createLocalKeyWrapper(masterSecret: string): KeyWrapper {
  const kek = deriveKey(masterSecret, "provider-credentials-kek");
  return {
    id: "local:v1",
    wrap: async (dataKey, aad) => aesGcmEncrypt(kek, dataKey, `kek|${aad}`),
    unwrap: async (wrapped, aad) => aesGcmDecrypt(kek, wrapped, `kek|${aad}`),
  };
}

export interface SealedSecret {
  ciphertext: string;
  wrappedDataKey: string;
  kekId: string;
}

/**
 * Envelope encryption: a fresh random data key encrypts the secret; the key
 * wrapper encrypts the data key. Both are bound to `aad`.
 */
export async function sealSecret(wrapper: KeyWrapper, plaintext: string, aad: string): Promise<SealedSecret> {
  const dataKey = randomBytes(32);
  try {
    return {
      ciphertext: aesGcmEncrypt(dataKey, Buffer.from(plaintext, "utf8"), aad),
      wrappedDataKey: await wrapper.wrap(dataKey, aad),
      kekId: wrapper.id,
    };
  } finally {
    dataKey.fill(0);
  }
}

/** Opens a sealed secret with whichever wrapper matches its `kekId`. */
export async function openSecret(wrappers: KeyWrapper[], sealed: SealedSecret, aad: string): Promise<string> {
  const wrapper = wrappers.find((w) => w.id === sealed.kekId);
  if (!wrapper) throw new Error(`no key wrapper for ${sealed.kekId}`);
  const dataKey = Buffer.from(await wrapper.unwrap(sealed.wrappedDataKey, aad));
  try {
    return aesGcmDecrypt(dataKey, sealed.ciphertext, aad).toString("utf8");
  } finally {
    dataKey.fill(0);
  }
}

/**
 * The token of a workspace's invitation link (ADR 0068): an HMAC of the link's id, so the same link can be shown
 * again while only its hash is stored. A new `AGENTES_SECRET` gives every link a token that no longer matches.
 */
export function inviteLinkToken(masterSecret: string, linkId: string): string {
  return createHmac("sha256", deriveKey(masterSecret, "invite-links")).update(linkId).digest("base64url");
}

/** The signature of a link a vendor fetches a Drive file from for an hour (ADR 0170: Threads' and TikTok's media). */
export function connectorMediaSignature(masterSecret: string, payload: string): string {
  return createHmac("sha256", deriveKey(masterSecret, "connector-media")).update(payload).digest("base64url");
}

/**
 * The token of an email invitation (ADR 0090): an HMAC of its id, as a workspace's link, so its link can be copied
 * again and sending it again keeps it, while only its hash is stored.
 */
export function invitationToken(masterSecret: string, invitationId: string): string {
  return createHmac("sha256", deriveKey(masterSecret, "invitations")).update(invitationId).digest("base64url");
}

/**
 * What only an email invitation's own message carries (ADR 0090): an HMAC of its id, on the emailed link's `?mail=`.
 * The link an admin copies has none, so accepting with it is what shows the mailbox got the message: only then does
 * the address count as confirmed.
 */
export function invitationMailProof(masterSecret: string, invitationId: string): string {
  return createHmac("sha256", deriveKey(masterSecret, "invitation-mail")).update(invitationId).digest("base64url");
}

/** The token in a routine's webhook address (ADR 0106), made the same way from its hook's key id. */
export function routineHookToken(masterSecret: string, keyId: string): string {
  return createHmac("sha256", deriveKey(masterSecret, "routine-hooks")).update(keyId).digest("base64url");
}

/**
 * What stands for a tool call's input in the operator API (ADR 0056): an HMAC of a hash of the input, keyed by this
 * server's secret and tied to the call's workspace, cut to 16 hex characters. Two calls of one workspace with equal
 * inputs have the same digest; it compares with no other workspace's or server's, and leads back to nothing.
 */
export function operatorInputDigest(masterSecret: string, orgId: string, inputHash: string): string {
  return createHmac("sha256", deriveKey(masterSecret, "operator-input-digest"))
    .update(`${orgId}:${inputHash}`)
    .digest("hex")
    .slice(0, 16);
}

/** A compact JWS (RFC 7515) of `claims` as a JWT, signed HS256 with the secret's UTF-8 bytes. */
export function signJwtHs256(claims: Record<string, unknown>, secret: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}`;
  return `${signed}.${createHmac("sha256", secret).update(signed).digest("base64url")}`;
}

/** The DER prefix that makes a 32-byte Ed25519 seed a PKCS #8 private key (RFC 8410). */
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/** An Ed25519 key pair from a 32-byte seed (ADR 0276 §6.6): the same seed always gives the same keys. */
export function ed25519FromSeed(seed: Uint8Array): { privateKey: KeyObject; publicKey: KeyObject } {
  if (seed.length !== 32) throw new Error("an Ed25519 seed is 32 bytes");
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(seed)]),
    format: "der",
    type: "pkcs8",
  });
  return { privateKey, publicKey: createPublicKey(privateKey) };
}

/** An Ed25519 public key as a JWK (RFC 8037): `{ kty: "OKP", crv: "Ed25519", x }`. */
export function ed25519Jwk(publicKey: KeyObject): { kty: "OKP"; crv: "Ed25519"; x: string } {
  const jwk = publicKey.export({ format: "jwk" });
  if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.x !== "string") throw new Error("not an Ed25519 key");
  return { kty: "OKP", crv: "Ed25519", x: jwk.x };
}

/**
 * A JWK's thumbprint (RFC 7638): SHA-256 of its required members in lexicographic order, with no spaces, base64url.
 * For an OKP key those are `crv`, `kty` and `x`. ADR 0276 §6.6 uses it as the `kid`.
 */
export function jwkThumbprint(jwk: { kty: "OKP"; crv: string; x: string }): string {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x });
  return createHash("sha256").update(canonical).digest("base64url");
}

/**
 * A compact JWS (RFC 7515) of `claims`, signed EdDSA over Ed25519 (RFC 8037), beside `signJwtHs256`. `header` adds
 * to `alg` (`typ`, `kid`); `alg` is always EdDSA, whatever `header` says.
 */
export function signJwtEdDsa(
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
  privateKey: KeyObject,
): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${part({ ...header, alg: "EdDSA" })}.${part(claims)}`;
  return `${signed}.${sign(null, Buffer.from(signed), privateKey).toString("base64url")}`;
}

/**
 * The fingerprint of a credential's value (ADR 0276 §3B.6): the first 16 bytes of HMAC-SHA256 under a key derived
 * for this purpose, base64url. It tells that a value changed without keeping anything that opens it.
 */
export function credentialFingerprint(masterSecret: string, value: string): string {
  return createHmac("sha256", deriveKey(masterSecret, "extension-credential"))
    .update(value)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
}

/** URL-safe random token, e.g. for invitation links. */
export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
