import Foundation
import Security

struct ClientIdentityError: Error {
  let message: String
}

/// Reads a PKCS#12 file. Kept free of Expo so the WebKit check in ci/ can compile it too.
struct ClientIdentity {
  let credential: URLCredential
  let name: String

  init(p12: Data, password: String) throws {
    var items: CFArray?
    let options = [kSecImportExportPassphrase as String: password] as CFDictionary
    let status = SecPKCS12Import(p12 as CFData, options, &items)
    guard status == errSecSuccess else {
      throw ClientIdentityError(message: status == errSecAuthFailed
        ? "iOS did not accept this certificate's password."
        : "iOS could not read this certificate file (error \(status)).")
    }
    guard let entry = (items as? [[String: Any]])?.first,
          let value = entry[kSecImportItemIdentity as String] else {
      throw ClientIdentityError(message: "This file has no private key. Export the certificate together with its key.")
    }
    let identity = value as! SecIdentity
    var certificate: SecCertificate?
    SecIdentityCopyCertificate(identity, &certificate)
    name = certificate.flatMap { SecCertificateCopySubjectSummary($0) as String? } ?? "Client certificate"
    // The identity already includes the leaf, so only the intermediates are passed along.
    let chain = (entry[kSecImportItemCertChain as String] as? [SecCertificate]) ?? []
    let intermediates = Array(chain.dropFirst())
    // iOS reads the first element without checking, so an empty array crashes the app.
    credential = URLCredential(identity: identity, certificates: intermediates.isEmpty ? nil : intermediates, persistence: .forSession)
  }
}
