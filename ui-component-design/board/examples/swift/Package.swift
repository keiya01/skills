// swift-tools-version: 6.0
import PackageDescription
let package = Package(name: "FilterModel", products: [.library(name: "FilterModel", targets: ["FilterModel"])], targets: [
    .target(name: "FilterModel"), .testTarget(name: "FilterModelTests", dependencies: ["FilterModel"])
])
