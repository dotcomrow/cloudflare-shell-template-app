import CryptoKit
import Foundation

func base64URL(_ bytes: Data) -> String {
    bytes.base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}

do {
    let arguments = CommandLine.arguments
    guard arguments.count == 4 else { exit(2) }
    let keyPath = URL(fileURLWithPath: arguments[1])
    let key = try P256.Signing.PrivateKey(pemRepresentation: String(contentsOf: keyPath, encoding: .utf8))
    let now = Int(Date().timeIntervalSince1970)
    let header = try JSONSerialization.data(withJSONObject: ["alg": "ES256", "kid": arguments[2], "typ": "JWT"])
    let claims: [String: Any] = ["iss": arguments[3], "iat": now, "exp": now + 300, "aud": "appstoreconnect-v1"]
    let payload = try JSONSerialization.data(withJSONObject: claims)
    let unsigned = "\(base64URL(header)).\(base64URL(payload))"
    let signature = try key.signature(for: Data(unsigned.utf8))
    print("\(unsigned).\(base64URL(signature.rawRepresentation))")
} catch {
    exit(1)
}
