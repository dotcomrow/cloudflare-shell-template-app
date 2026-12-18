// swift-tools-version: 5.9

import PackageDescription

let package = Package(
    name: "SuncoastAppleNotifications",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [
        .library(name: "SuncoastAppleNotifications", targets: ["SuncoastAppleNotifications"]),
    ],
    targets: [
        .target(name: "SuncoastAppleNotifications"),
        .testTarget(name: "SuncoastAppleNotificationsTests", dependencies: ["SuncoastAppleNotifications"]),
    ]
)
