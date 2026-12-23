import forge from 'node-forge';

const { asn1, pki, pkcs12, util } = forge;
const { Class, Type } = asn1;

/** Protects nothing: iOS just refuses files without a password. The Keychain guards the result. */
export const WRAP_PASSWORD = 'nanokvm-remote';

const seq = (...value: forge.asn1.Asn1[]) => asn1.create(Class.UNIVERSAL, Type.SEQUENCE, true, value);
const set = (...value: forge.asn1.Asn1[]) => asn1.create(Class.UNIVERSAL, Type.SET, true, value);
const oid = (id: string) => asn1.create(Class.UNIVERSAL, Type.OID, false, asn1.oidToDer(id).getBytes());
const octets = (bytes: string) => asn1.create(Class.UNIVERSAL, Type.OCTETSTRING, false, bytes);
const integer = (value: number) => asn1.create(Class.UNIVERSAL, Type.INTEGER, false, asn1.integerToDer(value).getBytes());
const explicit = (value: forge.asn1.Asn1) => asn1.create(Class.CONTEXT_SPECIFIC, 0, true, [value]);
const der = (value: forge.asn1.Asn1) => asn1.toDer(value).getBytes();
const data = (bytes: string) => seq(oid(pki.oids.data), explicit(octets(bytes)));

function open(file: string, password: string) {
  let parsed: forge.asn1.Asn1;
  try {
    parsed = asn1.fromDer(util.decode64(file), { strict: false, parseAllBytes: false } as any);
  } catch {
    throw new Error('This is not a .p12 file, or it is damaged.');
  }
  // Tools disagree on whether "no password" means an empty one or none at all.
  let failure: unknown;
  for (const attempt of password ? [password] : ['', null]) {
    try {
      return pkcs12.pkcs12FromAsn1(parsed, false, attempt as string);
    } catch (error) {
      failure = error;
    }
  }
  const message = failure instanceof Error ? failure.message : String(failure);
  if (/password|MAC could not|decrypt/i.test(message)) {
    throw new Error(password ? 'That password does not open this certificate file.' : 'This certificate file has a password. Enter it and try again.');
  }
  throw new Error(`This certificate file could not be read: ${message}`);
}

/**
 * Rewrites a .p12 (base64) in the older format that every iOS version accepts, locked with WRAP_PASSWORD.
 * Keys and certificates are copied as raw ASN.1, so elliptic curve keys work too.
 */
export function rewrapCertificate(file: string, password: string): string {
  const bags = open(file, password).safeContents.flatMap((content) => content.safeBags) as (forge.pkcs12.Bag & { asn1?: forge.asn1.Asn1 })[];
  const keyBag = bags.find((bag) => bag.type === pki.oids.pkcs8ShroudedKeyBag || bag.type === pki.oids.keyBag);
  const certBags = bags.filter((bag) => bag.type === pki.oids.certBag);
  if (!keyBag) throw new Error('This file has no private key. Export the certificate together with its key.');
  if (!certBags.length) throw new Error('This file has a private key but no certificate.');

  const keyId = keyBag.attributes?.localKeyId?.[0];
  const leaf = certBags.find((bag) => keyId && bag.attributes?.localKeyId?.[0] === keyId) ?? certBags[0];
  const link = set(seq(oid(pki.oids.localKeyId), set(octets('\x01'))));

  const certificates = [leaf, ...certBags.filter((bag) => bag !== leaf)].map((bag) => {
    const certificate = bag.asn1 ?? pki.certificateToAsn1(bag.cert!);
    const parts = [oid(pki.oids.certBag), explicit(seq(oid(pki.oids.x509Certificate), explicit(octets(der(certificate)))))];
    return seq(...parts, ...(bag === leaf ? [link] : []));
  });
  const keyInfo = keyBag.asn1 ?? pki.wrapRsaPrivateKey(pki.privateKeyToAsn1(keyBag.key!));
  const lockedKey = pki.encryptPrivateKeyInfo(keyInfo, WRAP_PASSWORD, { algorithm: '3des' });
  const key = seq(oid(pki.oids.pkcs8ShroudedKeyBag), explicit(lockedKey), link);

  const contents = der(seq(data(der(seq(...certificates))), data(der(seq(key)))));
  const salt = forge.random.getBytesSync(8);
  const rounds = 2048;
  const sha1 = forge.md.sha1.create();
  const macKey = (pkcs12 as any).generateKey(WRAP_PASSWORD, util.createBuffer(salt), 3, rounds, 20, sha1);
  const mac = forge.hmac.create();
  mac.start(sha1, macKey);
  mac.update(contents);
  const digest = seq(seq(oid(pki.oids.sha1), asn1.create(Class.UNIVERSAL, Type.NULL, false, '')), octets(mac.getMac().getBytes()));
  return util.encode64(der(seq(integer(3), data(contents), seq(digest, octets(salt), integer(rounds)))));
}
