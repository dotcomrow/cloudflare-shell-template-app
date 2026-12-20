import Foundation

let routing = NativeNavigation(appHost: "internal-preview.suncoast.systems",
                               gatewayHost: "login-internal.suncoast.systems", appSlug: "internal-preview")
let start = URL(string: "https://login-internal.suncoast.systems/start?app=internal-preview&return_to=https://example.com")!
let request = routing.loginURL(from: start, state: "attempt")!
let parameters = URLComponents(url: request, resolvingAgainstBaseURL: false)!.queryItems!
let callbackURL = parameters.first { $0.name == "return_to" }!.value!
assert(callbackURL == "https://internal-preview.suncoast.systems/auth/callback?native_state=attempt")
let callback = URL(string: callbackURL + "&gateway_code=test&return_to=https://example.com#ignore")!
assert(routing.confirmedCallback(callback, state: "attempt")?.absoluteString ==
       "https://internal-preview.suncoast.systems/auth/callback?gateway_code=test")
assert(routing.confirmedCallback(callback, state: "another-attempt") == nil)
assert(routing.confirmedCallback(URL(string: callbackURL + "&gateway_code=test&native_state=attempt")!, state: "attempt") == nil)
assert(routing.confirmedCallback(URL(string: callbackURL + "&gateway_code=a&gateway_code=b")!, state: "attempt") == nil)
assert(routing.confirmedCallback(URL(string: callbackURL + "&error=access_denied")!, state: "attempt") != nil)
assert(routing.loginURL(from: URL(string: "https://login-internal.suncoast.systems/start?app=internal")!, state: "test") == nil)
assert(routing.loginURL(from: URL(string: "https://login-internal.suncoast.systems.example.com/start?app=internal-preview")!, state: "test") == nil)
assert(!routing.isAppURL(URL(string: "https://someone@internal-preview.suncoast.systems")!))
assert(!routing.isAppURL(URL(string: "https://internal-preview.suncoast.systems:444/")!))
assert(!routing.isAppURL(URL(string: "https://internal.suncoast.systems/")!))
print("iOS navigation checks passed")
