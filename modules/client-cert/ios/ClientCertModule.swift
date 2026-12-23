import ExpoModulesCore
import Security

/// Stores one client certificate in the Keychain and gives it to react-native-webview.
public class ClientCertModule: Module {
  private let service = "nanokvm-client-certificate"

  public func definition() -> ModuleDefinition {
    Name("ClientCert")

    // Reads the picked file and deletes the app's temporary copy, since it holds a private key.
    AsyncFunction("takeFile") { (file: URL) -> String in
      defer { try? FileManager.default.removeItem(at: file) }
      return try Data(contentsOf: file).base64EncodedString()
    }

    AsyncFunction("importCertificate") { (base64: String, password: String) -> String in
      guard let data = Data(base64Encoded: base64) else {
        throw ClientCertException("The certificate file could not be read.")
      }
      let identity = try self.read(data, password)
      try self.save(data, password)
      try self.apply(identity.credential)
      return identity.name
    }

    // Returns the certificate's name, or nil when none is stored.
    AsyncFunction("loadCertificate") { () -> String? in
      guard let (data, password) = try self.stored() else {
        return nil
      }
      let identity = try self.read(data, password)
      try self.apply(identity.credential)
      return identity.name
    }

    AsyncFunction("removeCertificate") { () -> Void in
      SecItemDelete(self.query as CFDictionary)
      try self.apply(nil)
    }
  }

  private var query: [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "default"]
  }

  private func read(_ data: Data, _ password: String) throws -> ClientIdentity {
    do {
      return try ClientIdentity(p12: data, password: password)
    } catch let error as ClientIdentityError {
      throw ClientCertException(error.message)
    }
  }

  private func save(_ data: Data, _ password: String) throws {
    let value = try JSONEncoder().encode(StoredCertificate(p12: data, password: password))
    SecItemDelete(query as CFDictionary)
    var item = query
    item[kSecValueData as String] = value
    item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess else {
      throw ClientCertException("The certificate could not be saved in the Keychain (error \(status)).")
    }
  }

  private func stored() throws -> (Data, String)? {
    var request = query
    request[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &result)
    if status == errSecItemNotFound {
      return nil
    }
    guard status == errSecSuccess, let value = result as? Data else {
      throw ClientCertException("The saved certificate could not be read from the Keychain (error \(status)).")
    }
    let certificate = try JSONDecoder().decode(StoredCertificate.self, from: value)
    return (certificate.p12, certificate.password)
  }

  // Looked up by name because react-native-webview does not export a Swift module.
  private func apply(_ credential: URLCredential?) throws {
    let selector = NSSelectorFromString("setClientAuthenticationCredential:")
    guard let webView = NSClassFromString("RNCWebViewImpl") as? NSObject.Type, webView.responds(to: selector) else {
      throw ClientCertException("This build's web view does not support client certificates.")
    }
    _ = webView.perform(selector, with: credential)
  }
}

private struct StoredCertificate: Codable {
  let p12: Data
  let password: String
}

private final class ClientCertException: GenericException<String> {
  override var reason: String {
    param
  }
}
