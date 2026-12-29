// Passkeys (WebAuthn): signing in with a fingerprint, the face or the device's PIN instead of the password.
// Added in the profile (with the password, so a borrowed session cannot add one); only the public key is kept.
import { fail, enc, b64url } from "./util.js";
const dec = new TextDecoder();
const WAIT = 5 * 60e3, MOST = 10;
const fromB64url = s => { try { s = String(s || "").replace(/-/g, "+").replace(/_/g, "/"); return Uint8Array.from(atob(s), c => c.charCodeAt(0)); } catch { throw fail("a passkey's answer could not be read", 400, { code: "passkey" }); } };
const digest = async b => new Uint8Array(await crypto.subtle.digest("SHA-256", b));

/* ---------- CBOR: the little a passkey's answer needs ---------- */
function cbor(u8, at = 0) {
  let i = at;
  const read = () => {
    const b = u8[i++], mt = b >> 5, ai = b & 31; let n = ai;
    if (ai === 24) n = u8[i++];
    else if (ai === 25) { n = (u8[i] << 8) | u8[i + 1]; i += 2; }
    else if (ai === 26) { n = u8[i] * 2 ** 24 + (u8[i + 1] << 16) + (u8[i + 2] << 8) + u8[i + 3]; i += 4; }
    else if (ai > 26) throw fail("a passkey's answer could not be read", 400);
    if (mt === 0) return n; if (mt === 1) return -1 - n;
    if (mt === 2) { const v = u8.slice(i, i + n); i += n; return v; }
    if (mt === 3) { const v = dec.decode(u8.slice(i, i + n)); i += n; return v; }
    if (mt === 4) { const a = []; for (let k = 0; k < n; k++) a.push(read()); return a; }
    if (mt === 5) { const m = new Map(); for (let k = 0; k < n; k++) { const key = read(); m.set(key, read()); } return m; }
    if (mt === 7) return ai === 21 ? true : ai === 20 ? false : null;
    throw fail("a passkey's answer could not be read", 400);
  };
  const value = read(); return { value, end: i };
}
// authenticator data: who it is for, its flags, its counter, and (when made) the new key
function authData(a) {
  const flags = a[32], counter = ((a[33] << 24) >>> 0) + (a[34] << 16) + (a[35] << 8) + a[36], out = { rpHash: a.slice(0, 32), flags, counter };
  if (flags & 0x40) { const len = (a[53] << 8) | a[54]; out.credId = a.slice(55, 55 + len); out.cose = cbor(a, 55 + len).value; }
  return out;
}
function jwkOf(c) {
  const kty = c.get(1), alg = c.get(3);
  if (kty === 2 && alg === -7) return { kty: "EC", crv: "P-256", x: b64url(c.get(-2)), y: b64url(c.get(-3)), alg: "ES256" };
  if (kty === 3 && alg === -257) return { kty: "RSA", n: b64url(c.get(-1)), e: b64url(c.get(-2)), alg: "RS256" };
  throw fail("this kind of passkey is not supported", 400, { code: "passkey-kind" });
}
// an ECDSA signature comes as DER; Web Crypto wants r and s side by side
function rawSig(der) {
  let i = 2; const part = () => { i++; const n = der[i++]; let v = der.slice(i, i + n); i += n; while (v.length > 32 && v[0] === 0) v = v.slice(1); const o = new Uint8Array(32); o.set(v, 32 - v.length); return o; };
  const r = part(), s = part(), o = new Uint8Array(64); o.set(r); o.set(s, 32); return o;
}
async function checkSig(jwk, data, sig) {
  const ec = jwk.kty === "EC", algo = ec ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, ...(ec ? { crv: jwk.crv, x: jwk.x, y: jwk.y } : { n: jwk.n, e: jwk.e }), ext: true }, algo, false, ["verify"]);
  return crypto.subtle.verify(ec ? { name: "ECDSA", hash: "SHA-256" } : algo, key, ec ? rawSig(sig) : sig, data);
}
const where = req => { const u = new URL(req.url); return { rpId: u.hostname, origin: u.origin }; };
const sameBytes = (a, b) => a.length === b.length && a.every((x, k) => x === b[k]);
const bad = () => fail("this passkey could not be used", 400, { code: "passkey" });

async function ask(env, H, kind, userId = 0) {
  const c = b64url(H.rand(32)), t = H.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM passkey_challenges WHERE expires < ?").bind(t),
    env.DB.prepare("INSERT INTO passkey_challenges (challenge, kind, user_id, expires) VALUES (?, ?, ?, ?)").bind(c, kind, userId, t + WAIT)
  ]);
  return c;
}
// the browser's own words about what was signed: the right kind, this site, and a question we asked (it is used up here)
async function answered(env, H, req, given, type, kind, userId = 0) {
  let c; try { c = JSON.parse(dec.decode(fromB64url(given))); } catch { throw bad(); }
  if (c.type !== type || c.origin !== where(req).origin || c.crossOrigin) throw bad();
  const r = await env.DB.prepare("DELETE FROM passkey_challenges WHERE challenge = ? AND kind = ? AND user_id = ? AND expires > ? RETURNING challenge").bind(String(c.challenge || ""), kind, userId, H.now()).first();
  if (!r) throw fail("this request has expired — try again", 400, { code: "passkey" });
}
// made for this site, the person there (UP) and proved by finger, face or PIN (UV)
async function forUs(req, ad) {
  if (!sameBytes(ad.rpHash, await digest(enc.encode(where(req).rpId))) || (ad.flags & 5) !== 5) throw bad();
}

// H: index.js's helpers (need, limit, ip, checkPassword, signIn, log …)
export async function passkeyApi(req, env, H, p) {
  const M = req.method, DB = env.DB;
  if (p === "/auth/passkeys" && M === "GET") {
    const u = await H.need(req, env);
    const rows = (await DB.prepare("SELECT id, name, created_at, last_used FROM passkeys WHERE user_id = ? ORDER BY created_at").bind(u.id).all()).results;
    return H.json({ passkeys: rows });
  }
  // 1. the password, then the browser asks for the finger or face
  if (p === "/auth/passkeys/new" && M === "POST") {
    const u = await H.need(req, env), b = await H.body(req), { rpId } = where(req);
    await H.limit(env, `pw:${u.id}`, 10, 3600e3);
    if (!await H.checkPassword(u, String(b.password || ""))) throw fail("the current password is wrong", 400, { code: "current" });
    const have = (await DB.prepare("SELECT id FROM passkeys WHERE user_id = ?").bind(u.id).all()).results;
    if (have.length >= MOST) throw fail("ten devices at most", 400);
    return H.json({ challenge: await ask(env, H, "add", u.id), rp: { id: rpId, name: "LAPP" }, user: { id: b64url(enc.encode(String(u.id))), name: u.username, displayName: u.name || u.username },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], excludeCredentials: have.map(k => ({ type: "public-key", id: k.id })),
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" }, attestation: "none", timeout: 120000 });
  }
  // 2. the new key
  if (p === "/auth/passkeys" && M === "POST") {
    const u = await H.need(req, env), b = await H.body(req);
    await answered(env, H, req, b.clientDataJSON, "webauthn.create", "add", u.id);
    let ad, jwk; try { ad = authData(cbor(fromB64url(b.attestationObject)).value.get("authData")); jwk = jwkOf(ad.cose); } catch (e) { throw e.status ? e : bad(); }
    await forUs(req, ad);
    const r = await DB.prepare("INSERT INTO passkeys (id, user_id, public_key, counter, name, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING RETURNING id")
      .bind(b64url(ad.credId), u.id, JSON.stringify(jwk), ad.counter, String(b.name || "").trim().slice(0, 40), H.now()).first();
    if (!r) throw bad();
    await H.log(env, req, u.id, "account", "fingerprint or face sign-in added");
    return H.json({ ok: true });
  }
  if (p.startsWith("/auth/passkeys/") && M === "DELETE") {
    const u = await H.need(req, env);
    const r = await DB.prepare("DELETE FROM passkeys WHERE id = ? AND user_id = ? RETURNING id").bind(decodeURIComponent(p.slice(15)), u.id).first();
    if (r) await H.log(env, req, u.id, "account", "fingerprint or face sign-in removed");
    return H.json({ ok: !!r });
  }
  // signing in: the browser offers the passkeys it holds for this site, no name needed
  if (p === "/auth/passkey/ask" && M === "POST") {
    await H.limit(env, `pkask:${H.ip(req)}`, 40, 15 * 60e3);
    return H.json({ challenge: await ask(env, H, "login"), rpId: where(req).rpId, userVerification: "required", timeout: 120000 });
  }
  if (p === "/auth/passkey/login" && M === "POST") {
    await H.limit(env, `pklogin:${H.ip(req)}`, 20, 15 * 60e3);
    const b = await H.body(req);
    await answered(env, H, req, b.clientDataJSON, "webauthn.get", "login");
    const k = await DB.prepare("SELECT * FROM passkeys WHERE id = ?").bind(String(b.id || "")).first();
    if (!k) throw fail("this passkey is not known here", 401, { code: "passkey" });
    const a = fromB64url(b.authenticatorData); if (a.length < 37) throw bad();
    const ad = authData(a); await forUs(req, ad);
    const cd = await digest(fromB64url(b.clientDataJSON)), data = new Uint8Array(a.length + cd.length); data.set(a); data.set(cd, a.length);
    let ok = false; try { ok = await checkSig(JSON.parse(k.public_key), data, fromB64url(b.signature)); } catch {}
    if (!ok) throw fail("this passkey could not be used", 401, { code: "passkey" });
    if ((k.counter || ad.counter) && ad.counter <= k.counter) throw fail("this passkey may have been copied — it was refused", 401, { code: "passkey" });
    await DB.prepare("UPDATE passkeys SET counter = ?, last_used = ? WHERE id = ?").bind(ad.counter, H.now(), k.id).run();
    const u = await DB.prepare("SELECT * FROM users WHERE id = ?").bind(k.user_id).first();
    if (!u) throw bad();
    return H.signIn(env, req, u);
  }
  return null;
}
